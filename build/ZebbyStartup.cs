// Run inside the Store package so Windows resolves this package's StartupTask.
// The electron process starts this helper only to read or update the preference.
using System;
using Windows.ApplicationModel;

internal static class ZebbyStartup
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length != 1) return 2;
            StartupTask task = StartupTask.GetAsync("ZebbyLogin").AsTask().GetAwaiter().GetResult();
            switch (args[0])
            {
                case "get": break;
                case "enable":
                    if (task.State == StartupTaskState.Disabled)
                    {
                        Console.WriteLine(task.RequestEnableAsync().AsTask().GetAwaiter().GetResult());
                        return 0;
                    }
                    break;
                case "disable":
                    if (task.State == StartupTaskState.Enabled) task.Disable();
                    break;
                default: return 2;
            }
            Console.WriteLine(task.State);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
