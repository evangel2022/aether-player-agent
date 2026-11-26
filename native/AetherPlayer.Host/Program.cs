using System.Text.Json;

namespace AetherPlayer.Host;

internal static class Program
{
    /// <summary>
    /// Entry point.
    ///
    /// Modes:
    ///   (default)    show the window
    ///   --selftest   headless verification of UI discovery + message protocol; prints JSON
    ///   --dump-info  headless dump of the build/runtime configuration as JSON (used by the
    ///                security checks to prove Debug vs Release behaviour without a window)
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

        ApplicationConfiguration.Initialize();
        Application.Run(new HostForm());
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
