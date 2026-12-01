namespace AetherPlayer.Host;

/// <summary>
/// Locates the P0 UI on disk and describes how it is served to WebView2.
///
/// The P0 sources under <c>src/</c> remain the single authoritative copy --the host never
/// copies or forks them (P1-1-HOST-001 section 5). The directory is served through WebView2's
/// virtual-host mapping, which gives the page a normal <c>https://</c> origin backed by
/// local files, so ES modules, relative CSS and relative assets behave exactly as they do
/// in a browser --with no network access required.
///
/// Mapping root: <c>&lt;repo&gt;/src</c> ONLY (HOST-003-A). Previously the whole repository
/// root was mapped, which let the page's origin read <c>docs/</c>, <c>openspec/</c>,
/// <c>.gitignore</c> and anything else that is not git-ignored. Nothing outside <c>src/</c>
/// is needed to render the UI, so the mapping is narrowed to that directory.
/// </summary>
public static class UiRoot
{
    /// <summary>The virtual host the page is served from. Local-only, never reaches the network.</summary>
    public const string VirtualHostName = "app.aether.local";

    /// <summary>Directory (relative to the repository root) that is exposed to the page.</summary>
    public const string ServedDirectory = "src";

    /// <summary>Entry point, relative to <see cref="ServedDirectory"/>.</summary>
    public const string EntryPoint = "index.html";

    /// <summary>
    /// Resolves the served UI directory by checking, in order:
    ///  1. <c>&lt;exe dir&gt;\src\index.html</c> -- the shipped layout, where the UI folder
    ///     is carried next to the executable and there is no repository above it;
    ///  2. each ancestor of the executable, for a repository-rooted run in which the exe
    ///     lives under <c>bin\&lt;Config&gt;\net10.0-windows\win-x64</c>.
    ///
    /// The shipped layout is checked first because it is the only one that survives the
    /// exe being copied out of the repository, and because a nested <c>src</c> inside a
    /// build output must never win over the sibling copy that was shipped with it.
    /// </summary>
    /// <returns>The absolute <c>src</c> directory, or <c>null</c> when none is found.</returns>
    public static string? Find(string? executableDirectory = null)
    {
        var start = executableDirectory ?? AppContext.BaseDirectory;

        var shipped = Path.Combine(start, ServedDirectory, EntryPoint);
        if (File.Exists(shipped))
        {
            return Path.GetFullPath(Path.Combine(start, ServedDirectory));
        }

        foreach (var candidate in EnumerateCandidates(start))
        {
            var served = Path.Combine(candidate, ServedDirectory);
            var entry = Path.Combine(served, EntryPoint);
            if (File.Exists(entry))
            {
                return Path.GetFullPath(served);
            }
        }

        return null;
    }

    /// <summary>
    /// Candidate roots, nearest first: every ancestor of the executable directory.
    ///
    /// The executable lives under <c>bin\&lt;Config&gt;\net10.0-windows\win-x64</c>, so the
    /// repository root is several levels up. Walking ancestors (rather than assuming a fixed
    /// depth) keeps this working for a published build placed anywhere inside the repo.
    /// </summary>
    private static IEnumerable<string> EnumerateCandidates(string start)
    {
        var current = new DirectoryInfo(Path.GetFullPath(start));
        while (current is not null)
        {
            yield return current.FullName;
            current = current.Parent;
        }
    }

    /// <summary>Absolute filesystem path used as the WebView2 virtual-host mapping root.</summary>
    public static string ToVirtualHostRoot(string servedDirectory) => Path.GetFullPath(servedDirectory);

    /// <summary>URL the host navigates to. The entry point sits at the mapping root.</summary>
    public static string ToStartUrl() => $"https://{VirtualHostName}/{EntryPoint}";
}
