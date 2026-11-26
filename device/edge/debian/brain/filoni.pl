#!/usr/bin/perl
# Deterministic part of the mail routing on filoni (issues 688, 689; contract docs/filoni.md), run by
# brain-sort as user brain before and after the AI. Root-owned in /usr/local/share/brain like the
# prompt, so nothing in the vault can rewrite it. It never reads a mail's body beyond the lines it
# needs (the `## Scritto da Gio` section, the `From:` line of a forward) and never changes a body:
# only the frontmatter of a mail, the `## Registro` of a hub (append) and Impostazioni/Smistamento.md.
#   filoni.pl hubs VAULT                 active hubs (attivo, in pausa): "id<TAB>nome<TAB>path<TAB>stato"
#   filoni.pl route VAULT NOW < NAMES    explicit routing of Inbox mails (filone: line, [id] subject);
#                                        prints the names it moved
#   filoni.pl sync VAULT STATE NOW       manual moves (frontmatter filone vs folder) and answered
#                                        questions (smistata: domanda) -> examples; prints "N M"
#   filoni.pl count VAULT                number of examples in Smistamento.md
#   filoni.pl condense VAULT FILE NOW    replace the examples with the approved rules in FILE
# NOW is "AAAA-MM-GG HH:MM". Projects/Sumisura is never read nor written.
use strict;
use warnings;
use utf8;
use open qw(:std :encoding(UTF-8));
use File::Basename qw(basename dirname);
use File::Path qw(make_path);

my $SET = 'Impostazioni/Smistamento.md';

sub slurp { my ($f) = @_; open my $h, '<', $f or return undef; local $/; my $s = <$h>; close $h; $s }
sub spew {
	my ($f, $s) = @_;
	my $tmp = dirname($f) . '/.' . basename($f) . ".tmp$$";
	open my $h, '>', $tmp or die "write $f: $!"; print $h $s; close $h or die "write $f: $!";
	rename $tmp, $f or die "rename $f: $!";
}
# Frontmatter: (hash of simple "key: value" lines, text of the frontmatter, rest of the file).
sub fm {
	my ($s) = @_;
	return ({}, undef, $s) unless defined $s && $s =~ /\A---\n(.*?\n)?---\n/s;
	my ($head, $rest) = ($1 // '', substr($s, $+[0]));
	my %f;
	for (split /\n/, $head) {
		next unless /^([A-Za-z_][\w-]*):[ \t]*(.*?)\s*$/;
		my ($k, $v) = ($1, $2);
		$v = $1 if $v =~ /^"(.*)"$/ || $v =~ /^'(.*)'$/;
		$v =~ s/\\"/"/g;
		$f{$k} = $v;
	}
	(\%f, $head, $rest);
}
sub qv { my ($v) = @_; $v =~ s/["\\]//g; "\"$v\"" }
# Set keys in the frontmatter, the body untouched (byte for byte).
sub fm_set {
	my ($s, @kv) = @_;
	my (undef, $head, $rest) = fm($s);
	return undef unless defined $head;
	while (my ($k, $v) = splice @kv, 0, 2) {
		my $line = "$k: $v";
		$head =~ s/^\Q$k\E:.*$/$line/m or $head .= "$line\n";
	}
	"---\n$head---\n$rest";
}
# Text from a mail that ends up in a hub or in Smistamento.md: one line, no link or markup syntax.
sub clean {
	my ($t, $max) = @_;
	$t //= '';
	$t =~ s/[\r\n\t]+/ /g; $t =~ s/[\[\]|<>`#^*_~=]//g; $t =~ s/\s+/ /g; $t =~ s/^\s+|\s+$//g;
	$t = substr($t, 0, $max) . '…' if length $t > $max;
	$t;
}
sub hub_of {
	my ($dir) = @_;
	my $h = "$dir/" . basename($dir) . '.md';
	my ($f) = fm(slurp($h));
	return undef unless ($f->{tipo} // '') eq 'filone' && ($f->{id} // '') =~ /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
	{ id => $f->{id}, nome => $f->{nome} // basename($dir), stato => $f->{stato} // 'attivo', path => $h, dir => $dir };
}
sub hubs {
	my ($v, $all) = @_;
	my @h;
	for my $d (sort(glob("\Q$v\E/Projects/*")), $all ? sort(glob("\Q$v\E/Archive/Projects/*")) : ()) {
		next if !-d $d || $d eq "$v/Projects/Sumisura"; # never read nor written (issue 198)
		my $h = hub_of($d) or next;
		next if !$all && $h->{stato} !~ /^(attivo|in pausa)$/;
		push @h, $h;
	}
	@h;
}
# The real sender of a forwarded mail (its From:/Da: line), else the frontmatter's mittente.
sub sender {
	my ($f, $rest) = @_;
	if ($rest =~ /^## Mail inoltrata.*?^\s*(?:From|Da|De|Von)[ \t]*:[ \t]*([^\n]+)$/ms) {
		my $s = $1; $s =~ s/\s*<[^>]*>.*//; $s =~ s/"//g;
		return clean($s, 60) if $s =~ /\S/;
	}
	clean($f->{mittente}, 60);
}
sub da { my $s = sender(@_); $s ne "" ? " · da $s" : "" }
sub registro {
	my ($hub, $line) = @_;
	my $s = slurp($hub->{path}) // return;
	if ($s =~ /^## Registro[ \t]*\n/m) {
		my $start = $+[0];
		my $end = substr($s, $start) =~ /^## /m ? $start + $-[0] : length $s;
		my $sec = substr($s, $start, $end - $start);
		my ($body, $tail) = $sec =~ /\A(.*?)(\n*)\z/s;
		$body = $body =~ /\S/ ? "$body\n" : "\n";
		$tail = $end < length $s ? "\n" : '';
		substr($s, $start, $end - $start) = $body . $line . "\n" . $tail;
	} else {
		$s =~ s/\n*\z/\n\n## Registro\n\n$line\n/;
	}
	spew($hub->{path}, $s);
}
sub settings {
	my ($v) = @_;
	my $f = "$v/$SET";
	return $f if -e $f;
	make_path(dirname($f));
	spew($f, "# Smistamento delle mail sui filoni\n\n"
		. "Lo legge brain prima di ogni smistamento di una mail. Gli esempi li aggiunge il server: risposte di Gio "
		. "alle domande di smistamento e mail che Gio ha spostato a mano in un altro filone. Oltre circa 40 esempi "
		. "brain propone regole condensate nel tracker e sostituisce gli esempi solo dopo il sì di Gio.\n\n"
		. "## Regole\n\n## Esempi\n");
	$f;
}
sub example {
	my ($v, $line) = @_;
	my $f = settings($v);
	my $s = slurp($f);
	$s =~ s/\n*\z/\n/;
	$s .= "\n## Esempi\n" unless $s =~ /^## Esempi/m;
	$s .= "\n" if $s =~ /^## Esempi[ \t]*\n\z/m;
	# Examples are the last section: append at the end.
	spew($f, "$s$line\n");
}
sub count {
	my ($v) = @_;
	my $s = slurp("$v/$SET") // return 0;
	return 0 unless $s =~ /^## Esempi[ \t]*\n(.*?)(?=^## |\z)/ms;
	scalar(() = $1 =~ /^- /mg);
}

my ($cmd, $v) = (shift // '', shift // '');
-d $v or die "usage: filoni.pl hubs|route|sync|count|condense VAULT ...\n";

if ($cmd eq 'hubs') {
	print join("\t", $_->{id}, clean($_->{nome}, 80), substr($_->{path}, length($v) + 1), $_->{stato}), "\n" for hubs($v);
} elsif ($cmd eq 'route') {
	my $now = shift // die "NOW\n";
	my @act = hubs($v);
	my %by;
	for (@act) { $by{lc $_->{id}} = $_; $by{lc clean($_->{nome}, 80)} //= $_; }
	while (my $n = <STDIN>) {
		chomp $n;
		next unless $n =~ /^[^\/]+\.md$/;
		my $p = "$v/Inbox/$n";
		my $s = slurp($p) // next;
		my ($f, undef, $rest) = fm($s);
		next unless ($f->{origine} // '') eq 'mail';
		my ($want, $why);
		if ($rest =~ /^## Scritto da Gio[ \t]*\n(.*?)(?=^## |\z)/ms) {
			my $mine = $1;
			($want, $why) = ($1, 'indicato da Gio nella mail (riga filone)') if $mine =~ /^[ \t>*-]*filone[ \t]*:[ \t]*(\S[^\n]*?)\s*$/mi;
		}
		if (!defined $want && ($f->{oggetto} // '') =~ /^\s*(?:(?:fwd?|i|inoltro|r|re|tr|wg)\s*:\s*)*\[([A-Za-z0-9._-]+)\]/i) {
			($want, $why) = ($1, "indicato da Gio nell'oggetto ([$1])");
		}
		next unless defined $want;
		$want =~ s/^\[\[|\]\]$//g; $want =~ s/^["']|["']$//g;
		my $hub = $by{lc clean($want, 80)} or next; # unknown or not active: the AI asks
		my $mdir = "$hub->{dir}/Mail";
		next if -e "$mdir/$n";
		make_path($mdir);
		my $new = fm_set($s, filone => $hub->{id}, smistata => 'owner', motivo => qv($why)) // next;
		spew($p, $new);
		rename $p, "$mdir/$n" or next;
		(my $link = $n) =~ s/\.md$//;
		registro($hub, "- $now · mail · [[Mail/$link]]" . da($f, $rest) . " · " . clean($f->{oggetto}, 80));
		print "$n\n";
	}
} elsif ($cmd eq 'sync') {
	my ($st, $now) = (shift // die("STATE\n"), shift // die("NOW\n"));
	my $day = substr($now, 0, 10);
	my $done = "$st/examples-done";
	my %seen = map { chomp; ($_ => 1) } (-e $done ? do { open my $h, '<', $done; <$h> } : ());
	my ($moved, $ex) = (0, 0);
	my @new;
	for my $hub (hubs($v, 1)) {
		for my $p (sort glob("\Q$hub->{dir}\E/Mail/*.md")) {
			my $s = slurp($p) // next;
			my ($f, undef, $rest) = fm($s);
			my $n = basename($p);
			(my $link = $n) =~ s/\.md$//;
			my $was = $f->{filone} // '';
			next if $was eq '';
			my $line = "- $day" . da($f, $rest) . ' · «' . clean($f->{oggetto}, 80) . "» → $hub->{id}";
			if ($was ne $hub->{id}) {
				# Moved by hand into another filone: a correction by the owner.
				my $new = fm_set($s, filone => $hub->{id}, smistata => 'owner', motivo => qv("spostata a mano da Gio (era $was)")) // next;
				spew($p, $new);
				registro($hub, "- $now · mail · [[Mail/$link]]" . da($f, $rest) . " · spostata qui da Gio (era $was)");
				example($v, "$line · corretto dall'owner (era " . clean($was, 40) . ')');
				push @new, $n; $moved++;
			} elsif (($f->{smistata} // '') eq 'domanda' && !$seen{$n}) {
				my $m = clean($f->{motivo}, 160);
				example($v, $line . ' · risposta di Gio' . ($m ne '' ? ": $m" : ''));
				push @new, $n; $ex++;
			}
		}
	}
	if (@new) { open my $h, '>>', $done or die "$done: $!"; print $h "$_\n" for @new; close $h; }
	print "$moved $ex\n";
} elsif ($cmd eq 'count') {
	print count($v), "\n";
} elsif ($cmd eq 'condense') {
	my ($file, $now) = (shift // die("FILE\n"), shift // die("NOW\n"));
	my $rules = slurp($file) // die "no proposal\n";
	$rules =~ s/^#+[ \t]+/### /mg; # its headings stay inside ## Regole
	$rules =~ s/^\s+|\s+$//g;
	my $f = settings($v);
	my $s = slurp($f);
	$s =~ s/^## Regole[ \t]*\n.*?(?=^## |\z)//ms;
	$s =~ s/^## Esempi[ \t]*\n.*?(?=^## |\z)//ms;
	$s =~ s/\n*\z/\n/;
	spew($f, "$s\n## Regole\n\n$rules\n\n## Esempi\n\nEsempi condensati nelle regole il " . substr($now, 0, 10)
		. " con il sì di Gio (quelli di prima sono nella storia git del vault).\n\n");
} else {
	die "usage: filoni.pl hubs|route|sync|count|condense VAULT ...\n";
}
