use strict; use warnings;
my $bad = 0;
for my $file (@ARGV) {
  open(my $fh, '<', $file) or die "$file: $!";
  my @lines = <$fh>; close $fh;
  for (my $i = 0; $i < @lines; $i++) {
    next unless $lines[$i] =~ /^(\s*)(?:let|var)\s+(\w+)\b[^=]*=[^=].*\{[^}]*$/;
    my ($indent, $name) = (length $1, $2);
    for (my $j = $i + 1; $j < @lines; $j++) {
      my $line = $lines[$j];
      next if $line =~ /^\s*$/;
      $line =~ /^(\s*)/;
      last if length($1) <= $indent;
      if ($line =~ /(?<![.\w])\Q$name\E\s*\(/) {
        printf "%s:%d: '%s' is called inside its own initializer, which names the local constant on some Swift compilers. Qualify the call (Self.%s) or rename the constant.\n", $file, $j + 1, $name, $name;
        $bad = 1;
      }
    }
  }
}
exit $bad;
