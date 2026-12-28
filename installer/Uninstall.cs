using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

internal static class Uninstall
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] == "--remove")
            {
                int pid = Int32.Parse(args[1]);
                try
                {
                    using (Process parent = Process.GetProcessById(pid))
                        if (!parent.WaitForExit(10000)) throw new IOException("No se pudo cerrar el desinstalador anterior.");
                }
                catch (ArgumentException) { }
                using (Mutex mutex = new Mutex(false, @"Local\Presence.Setup.xmanusaddy"))
                {
                    if (!mutex.WaitOne(0)) throw new IOException("Ya hay una operación de instalación en curso.");
                    try
                    {
                        InstallPaths.RequireOwned(InstallPaths.Root);
                        InstallPaths.RequireStopped();
                        InstallPaths.RemovePayload(InstallPaths.Root);
                        InstallPaths.Unregister();
                    }
                    finally { mutex.ReleaseMutex(); }
                }
                MessageBox.Show("Presence se desinstaló. Tu configuración y presets privados se conservaron.", "Presence", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            InstallPaths.RequireOwned(InstallPaths.Root);
            InstallPaths.RequireStopped();
            if (MessageBox.Show("¿Desinstalar Presence? Se conservarán tu configuración y presets.", "Desinstalar Presence", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
                return 0;
            // Run a copy in the user's temporary folder so the installed
            // uninstaller is no longer locked during file removal.
            string copy = Path.Combine(Path.GetTempPath(), "Presence-Uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(Application.ExecutablePath, copy);
            using (Process child = Process.Start(new ProcessStartInfo(copy, "--remove " + Process.GetCurrentProcess().Id) {
                UseShellExecute = false, CreateNoWindow = true
            })) { }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Presence", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
