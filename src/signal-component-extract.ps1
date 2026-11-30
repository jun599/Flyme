$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath($env:FLYME_COMPONENT_TARGET)
if ([IO.Directory]::GetFileSystemEntries($root).Count -ne 0) { throw 'Expected a new component directory' }
$zip = [IO.Compression.ZipFile]::OpenRead($env:FLYME_COMPONENT_ARCHIVE)
try {
    if ($zip.Entries.Count -gt 4096) { throw 'Too many component files' }
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $buffer = [byte[]]::new(131072)
    [long]$total = 0
    foreach ($entry in $zip.Entries) {
        $name = $entry.FullName
        if ($name.Length -gt 512 -or !$seen.Add($name) -or
            ($name -cne 'runtime.json' -and $name -cne 'SignalWindowHost.exe' -and !$name.StartsWith('client/', [StringComparison]::Ordinal))) { throw 'Invalid component entry' }
        foreach ($part in $name.Split('/')) {
            if ($part -notmatch '^[a-zA-Z0-9_@.+-]+$' -or $part.EndsWith('.') -or
                $part -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)') { throw 'Invalid component path' }
        }
        $kind = ($entry.ExternalAttributes -shr 16) -band 0xf000
        if (($kind -ne 0 -and $kind -ne 0x8000) -or ($entry.ExternalAttributes -band 0x410) -ne 0) { throw 'Only ordinary files are accepted' }
        $total += $entry.Length
        if ($entry.Length -lt 0 -or $total -gt 2GB) { throw 'Uncompressed component is too large' }
        $dest = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $name))
        if (!$dest.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Entry outside component' }
        $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        $source = $entry.Open()
        try {
            $target = [IO.File]::Open($dest, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
            try {
                [long]$size = 0
                while (($count = $source.Read($buffer,0,$buffer.Length)) -gt 0) {
                    $size += $count
                    if ($size -gt $entry.Length) { throw 'Entry length mismatch' }
                    $target.Write($buffer,0,$count)
                }
                if ($size -ne $entry.Length) { throw 'Truncated entry' }
            } finally { $target.Dispose() }
        } finally { $source.Dispose() }
    }
} finally { $zip.Dispose() }
