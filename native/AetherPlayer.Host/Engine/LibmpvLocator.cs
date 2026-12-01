namespace AetherPlayer.Host.Engine;

/// <summary>
/// Where a libmpv candidate came from. Reported in diagnostics so a user can tell an
/// environment override from a bundled copy at a glance.
/// </summary>
internal enum LibmpvSource
{
    /// <summary><c>AETHER_LIBMPV_PATH</c>: a developer/diagnostic override.</summary>
    EnvironmentOverride,

    /// <summary><c>&lt;exe dir&gt;\libmpv-2.dll</c>: the file shipped next to the host.</summary>
    AppDirectory,

    /// <summary><c>&lt;exe dir&gt;\libmpv\libmpv-2.dll</c>: the bundled sub-directory layout.</summary>
    AppLibmpvSubdirectory,
}

/// <summary>One place the locator looked, and whether it found anything.</summary>
internal sealed record LibmpvCandidate(string Path, LibmpvSource Source, bool Exists);

/// <summary>
/// Result of a discovery attempt: the chosen library plus everything that was tried.
/// </summary>
internal sealed record LibmpvLocation(
    string? Path,
    LibmpvSource? Source,
    IReadOnlyList<LibmpvCandidate> Probed)
{
    internal bool Found => Path is not null;

    /// <summary>
    /// A message safe to show a user. Lists every path that was tried so a missing
    /// deployment is diagnosable without attaching a debugger.
    /// </summary>
    internal string DescribeFailure()
    {
        var lines = new List<string>
        {
            "libmpv-2.dll was not found. Playback is unavailable.",
            "Looked in:",
        };

        foreach (var c in Probed)
        {
            lines.Add($"  - {c.Path.Via(c.Source)}");
        }

        lines.Add(
            "Place libmpv-2.dll next to AetherPlayer.Host.exe, or in a 'libmpv' " +
            "sub-directory of it, then restart. Developers may also set " +
            "AETHER_LIBMPV_PATH to an absolute path.");

        return string.Join(Environment.NewLine, lines);
    }
}

internal static class LibmpvCandidateExtensions
{
    /// <summary>Formats a candidate as "path (source)" for the failure message.</summary>
    internal static string Via(this string path, LibmpvSource source) => source switch
    {
        LibmpvSource.EnvironmentOverride => path + "  [from AETHER_LIBMPV_PATH]",
        LibmpvSource.AppDirectory => path + "  [next to the executable]",
        LibmpvSource.AppLibmpvSubdirectory => path + "  [libmpv sub-directory]",
        _ => path,
    };
}

/// <summary>
/// Finds libmpv-2.dll without any configuration.
///
/// Deliberately narrow: it probes a fixed, enumerated list of locations relative to
/// the running executable, in priority order, and stops at the first hit. It never
/// enumerates drives, never consults %PATH%, never reads the registry and never walks
/// parent directories -- all of those would make the loaded library depend on whatever
/// happens to be installed on the machine, which is exactly what a bundled runtime is
/// meant to avoid.
///
/// Order:
///   1. <c>AETHER_LIBMPV_PATH</c>  -- explicit override, wins when set; lets a developer
///                                    or a support engineer point at any build.
///   2. <c>&lt;exe dir&gt;\libmpv-2.dll</c>
///   3. <c>&lt;exe dir&gt;\libmpv\libmpv-2.dll</c>
///
/// Pure apart from <see cref="File.Exists"/> on those three paths, so the unit tests
/// can drive it with any directory without touching the real deployment.
/// </summary>
internal static class LibmpvLocator
{
    /// <summary>File name of the shared library, as libmpv itself exports it.</summary>
    internal const string LibraryFileName = "libmpv-2.dll";

    /// <summary>Environment variable that overrides discovery when set.</summary>
    internal const string OverrideVariable = "AETHER_LIBMPV_PATH";

    /// <summary>Sub-directory that may hold the bundled library.</summary>
    internal const string BundledSubdirectory = "libmpv";

    /// <summary>
    /// Resolves libmpv for the process running out of <paramref name="appDirectory"/>.
    /// </summary>
    /// <param name="appDirectory">Directory of the host executable.</param>
    /// <param name="environmentOverride">
    /// Raw value of <c>AETHER_LIBMPV_PATH</c>, or null. Passed in rather than read here
    /// so tests never have to mutate the process environment.
    /// </param>
    internal static LibmpvLocation Resolve(string appDirectory, string? environmentOverride)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(appDirectory);

        var probed = new List<LibmpvCandidate>(3);

        // 1. Developer / diagnostic override. An override that does not point at a file
        //    is NOT silently skipped: reporting it as the chosen-but-missing path is what
        //    turns "I set the variable and nothing happened" into a readable error.
        if (!string.IsNullOrWhiteSpace(environmentOverride))
        {
            var overridePath = environmentOverride.Trim();
            var exists = File.Exists(overridePath);
            probed.Add(new LibmpvCandidate(overridePath, LibmpvSource.EnvironmentOverride, exists));

            if (!exists)
            {
                return new LibmpvLocation(null, null, probed);
            }

            return new LibmpvLocation(overridePath, LibmpvSource.EnvironmentOverride, probed);
        }

        // 2. Next to the executable.
        var beside = Path.Combine(appDirectory, LibraryFileName);
        var besideExists = File.Exists(beside);
        probed.Add(new LibmpvCandidate(beside, LibmpvSource.AppDirectory, besideExists));
        if (besideExists)
        {
            return new LibmpvLocation(beside, LibmpvSource.AppDirectory, probed);
        }

        // 3. The bundled sub-directory.
        var nested = Path.Combine(appDirectory, BundledSubdirectory, LibraryFileName);
        var nestedExists = File.Exists(nested);
        probed.Add(new LibmpvCandidate(nested, LibmpvSource.AppLibmpvSubdirectory, nestedExists));
        if (nestedExists)
        {
            return new LibmpvLocation(nested, LibmpvSource.AppLibmpvSubdirectory, probed);
        }

        return new LibmpvLocation(null, null, probed);
    }

    /// <summary>
    /// Resolves against the real application directory and the real environment.
    /// </summary>
    internal static LibmpvLocation ResolveForApplication()
        => Resolve(AppContext.BaseDirectory, Environment.GetEnvironmentVariable(OverrideVariable));
}
