namespace AetherPlayer.Host;

/// <summary>
/// Turns a raw argv array into the list of media files the player should open.
///
/// Windows hands a double-clicked file to the process as a single argv element, already
/// dequoted. Paths with spaces therefore arrive intact, but the shell can also emit several
/// elements for one "Open with" invocation, so the parser keeps every non-flag argument and
/// normalises it rather than trusting argv[0..1].
///
/// Anything starting with "--" is treated as a host switch and never as a path: a file named
/// "--help.mp4" is not addressable through the shell verb anyway, and swallowing switches here
/// keeps Main's dispatch order unambiguous.
/// </summary>
internal static class CommandLine
{
    /// <summary>File arguments from <paramref name="args"/>, absolute where resolvable, de-duplicated.</summary>
    public static string[] MediaFiles(string[] args)
    {
        if (args is null || args.Length == 0)
        {
            return Array.Empty<string>();
        }

        var files = new List<string>(args.Length);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var raw in args)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            // Host switches are not media.
            if (raw.StartsWith("--", StringComparison.Ordinal))
            {
                continue;
            }

            var candidate = raw.Trim();

            // Explorer sometimes hands over a quoted token if the verb was registered without
            // %1 quoting. Strip one surrounding pair so "C:\a b.mp4" survives.
            if (candidate.Length >= 2
                && candidate[0] == '"' && candidate[^1] == '"')
            {
                candidate = candidate[1..^1];
            }

            if (candidate.Length == 0)
            {
                continue;
            }

            // Resolve so the same file via different relative forms de-duplicates once. A path
            // that does not exist is still reported: HostForm decides how to surface it.
            string resolved;
            try
            {
                resolved = Path.GetFullPath(candidate);
            }
            catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
            {
                // Malformed path: keep the raw text so the user sees what was attempted.
                resolved = candidate;
            }

            if (seen.Add(resolved))
            {
                files.Add(resolved);
            }
        }

        return files.ToArray();
    }

    /// <summary>True when the extension is one the shell verb list registers.</summary>
    public static bool IsRegisteredMedia(string path)
    {
        var ext = Path.GetExtension(path);
        return ext.Length > 0 && RegisteredExtensionSet.Contains(ext);
    }

    /// <summary>
    /// Extensions the installer registers. Kept here so the host and the packaging script cannot
    /// drift: the association list is derived from this single array.
    /// </summary>
    public static readonly string[] RegisteredExtensions =
    {
        ".mp4", ".mkv",
        ".avi", ".mov", ".wmv", ".webm", ".m4v",
        ".flv",
    };

    private static readonly HashSet<string> RegisteredExtensionSet =
        new(RegisteredExtensions, StringComparer.OrdinalIgnoreCase);
}
