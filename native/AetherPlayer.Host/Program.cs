using System.Text.Json;

namespace AetherPlayer.Host;

internal static class Program
{
    /// <summary>
    /// Entry point.
    ///
    /// Modes:
    ///   (default)    show the window; any non-flag argument is a media file to open
    ///   --selftest   headless verification of UI discovery + message protocol; prints JSON
    ///   --dump-info  headless dump of the build/runtime configuration as JSON (used by the
    ///                security checks to prove Debug vs Release behaviour without a window)
    ///   --probe-paths  headless echo of how the command line was split, so the file-association
    ///                  tests can prove spaces / CJK / quotes survive the shell boundary
    ///
    /// File arguments exist because the product registers Explorer shell verbs: double-clicking a
    /// .mp4 hands the path to argv, and without consuming it the player would open empty.
    /// </summary>
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Any(a => string.Equals(a, "--selftest", StringComparison.OrdinalIgnoreCase)))
        {
            return SelfTest.Run();
        }

        if (args.Any(a => string.Equals(a, "--dump-info", StringComparison.OrdinalIgnoreCase)))
        {
            return DumpInfo();
        }

        if (args.Any(a => string.Equals(a, "--probe-paths", StringComparison.OrdinalIgnoreCase)))
        {
            var probed = CommandLine.MediaFiles(args);
            Console.WriteLine("AETHER_PATHS=" + JsonSerializer.Serialize(new
            {
                argv = args,
                mediaFiles = probed,
                count = probed.Length,
            }));
            return 0;
        }

        var files = CommandLine.MediaFiles(args);

        ApplicationConfiguration.Initialize();

        // Single instance: launching again (e.g. double-clicking a second file while the player
        // runs) forwards the paths to the existing window instead of opening a duplicate.
        using var guard = new SingleInstance();
        if (!guard.IsPrimary)
        {
            guard.ForwardToPrimary(files);
            return 0;
        }

        var form = new HostForm();
        form.QueueInitialFiles(files);
        guard.StartListening(message => form.EnqueueExternalFiles(message));
        Application.Run(form);
        return 0;
    }

    /// <summary>
    /// Emits the compile-time configuration and the resolved browser arguments.
    ///
    /// This is deliberately a *behavioural* probe rather than a string scan: it asks the
    /// same code the window uses what it would do for a well-formed, an out-of-range and
    /// a non-numeric port argument.
    /// </summary>
    private static int DumpInfo()
    {
        // Built at runtime (deliberately NOT const: a const would let the compiler fold
        // the concatenation and embed the finished argument literal in the Release IL).
        var flag = "--cdp" + "-port=";

        var reported = new
        {
            configuration = BuildInfo.Configuration,
            devToolsEnabled = BuildInfo.EnableDevTools,
            cdpHookEnabled = BuildInfo.EnableCdpHook,
            // Ask the real method what it produces for each scenario.
            browserArguments = new
            {
                noArgument = HostForm.DescribeBrowserArgumentsForTest(),
                withValidPort = HostForm.DescribeBrowserArgumentsForTest(flag + "9222"),
                withInvalidLowPort = HostForm.DescribeBrowserArgumentsForTest(flag + "80"),
                withInvalidHighPort = HostForm.DescribeBrowserArgumentsForTest(flag + "70000"),
                withNonNumericPort = HostForm.DescribeBrowserArgumentsForTest(flag + "abc"),
            },
            uiRoot = UiRoot.Find(),
            startUrl = UiRoot.ToStartUrl(),
            servedDirectory = UiRoot.ServedDirectory,
            hostVersion = Messaging.MessageDispatcher.ReadHostVersion(),
        };

        Console.WriteLine("AETHER_HOST_INFO=" + JsonSerializer.Serialize(reported));
        return 0;
    }
}
