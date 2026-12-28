using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class Launcher
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string server = InstallPaths.Item(root, "server.js");
            string bundled = InstallPaths.Item(root, "runtime/node.exe");
            string node = File.Exists(bundled) ? bundled : InstallPaths.FindSystemNode();
            if (args.Length == 1 && args[0] == "--verify-local")
                return node != null && File.Exists(server) ? 0 : 1;
            if (node == null || !File.Exists(server))
                throw new IOException("Faltan archivos del programa. Vuelve a ejecutar el instalador de Presence.");
#if LOCAL_LAUNCHER
            // The developer's exe runs beside the original source and data.
            // It never embeds, copies or overwrites personal configuration.
            string dataDirectory = root;
#else
            string dataDirectory = InstallPaths.Data;
#endif
            Directory.CreateDirectory(dataDirectory);
            ProcessStartInfo start = new ProcessStartInfo();
            start.FileName = node;
            start.Arguments = "\"" + server + "\" --open";
            start.WorkingDirectory = root;
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.EnvironmentVariables["PRESENCE_DATA_DIR"] = dataDirectory;
            // Keep the packaged app on the documented localhost port.
            start.EnvironmentVariables.Remove("PORT");
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            using (Process child = Process.Start(start)) { }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Presence", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
