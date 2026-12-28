using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using Microsoft.Win32;

internal static class InstallPaths
{
    internal const string Identity = "xmanusaddy/discord-rpc-app";
    internal const string Marker = "presence-install.id";
    internal const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Presence.xmanusaddy";
    internal static readonly string Parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
    internal static readonly string Root = Path.Combine(Parent, "Presence");
    internal static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Presence");
    internal static readonly string[] Payload = {
        "Presence.exe", "Uninstall.exe", "package.json", "server.js", "discord-ipc.js",
        "update-check.js", "voice-pkce.js", "tray.ps1", "README.md", "CHANGELOG.md", "LICENSE", "public/index.html", "public/style.css", "public/app.js", "public/presence.png", "public/presence.ico"
    };
    internal static readonly string[] Runtime = { "runtime/node.exe", "runtime/LICENSE", "runtime/version.txt" };

    internal static string Item(string root, string file)
    {
        return Path.Combine(root, file.Replace('/', Path.DirectorySeparatorChar));
    }

    internal static void NoReparse(string path)
    {
        if ((Directory.Exists(path) || File.Exists(path)) &&
            (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("No se pueden modificar enlaces o puntos de reanálisis: " + path);
    }

    internal static void RequireOwned(string root)
    {
        NoReparse(root);
        string marker = Item(root, Marker);
        NoReparse(marker);
        if (!File.Exists(marker) || File.ReadAllText(marker).Trim() != Identity)
            throw new IOException("La carpeta no corresponde a una instalación de Presence: " + root);
        NoReparse(Item(root, "public"));
        NoReparse(Item(root, "runtime"));
    }

    internal static void RequireStopped()
    {
        // The source version and an installation using system Node can both
        // own the local port. Don't replace files under a running instance.
        bool occupied = false;
        try
        {
            using (TcpClient client = new TcpClient())
            {
                IAsyncResult result = client.BeginConnect("127.0.0.1", 47291, null, null);
                if (result.AsyncWaitHandle.WaitOne(350))
                {
                    client.EndConnect(result);
                    occupied = client.Connected;
                }
            }
        }
        catch (SocketException) { }
        if (occupied)
            throw new InvalidOperationException("Presence está abierto o su puerto está ocupado. Cierra Presence completamente desde la bandeja y vuelve a intentarlo.");
        string target = Item(Root, "runtime/node.exe");
        foreach (Process process in Process.GetProcessesByName("node"))
        {
            using (process)
            {
                string executable = null;
                try { executable = process.MainModule.FileName; }
                catch (System.ComponentModel.Win32Exception) { }
                catch (InvalidOperationException) { }
                if (String.Equals(executable, target, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Cierra Presence completamente desde la bandeja del sistema y vuelve a intentarlo.");
            }
        }
    }

    internal static string FindSystemNode()
    {
        // Standard installation location; don't run an arbitrary node.exe
        // found in the current directory or an untrusted PATH entry.
        string node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
        if (!File.Exists(node)) return null;
        try
        {
            ProcessStartInfo info = new ProcessStartInfo(node, "--version");
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            using (Process process = Process.Start(info))
            {
                if (!process.WaitForExit(3000)) { process.Kill(); return null; }
                string output = process.StandardOutput.ReadToEnd().Trim().TrimStart('v');
                Version version;
                if (process.ExitCode == 0 && Version.TryParse(output, out version) && version.Major >= 18)
                    return node;
            }
        }
        catch { }
        return null;
    }

    // Only remove our known program files. Never recursively delete arbitrary
    // directories or delete the user's separate data directory.
    internal static void RemovePayload(string root)
    {
        if (!Directory.Exists(root)) return;
        RequireOwned(root);
        foreach (string file in Payload) RemoveFile(Item(root, file));
        foreach (string file in Runtime) RemoveFile(Item(root, file));
        RemoveFile(Item(root, "runtime-download.zip"));
        RemoveIfEmpty(Item(root, "public"));
        RemoveIfEmpty(Item(root, "runtime"));
        RemoveFile(Item(root, Marker));
        RemoveIfEmpty(root);
    }
    private static void RemoveFile(string file)
    {
        NoReparse(file);
        if (File.Exists(file)) File.Delete(file);
    }
    private static void RemoveIfEmpty(string directory)
    {
        NoReparse(directory);
        if (Directory.Exists(directory) && Directory.GetFileSystemEntries(directory).Length == 0)
            Directory.Delete(directory, false);
    }

    private static string ShortcutPath(Environment.SpecialFolder folder)
    {
        return Path.Combine(Environment.GetFolderPath(folder), "Presence - Discord.lnk");
    }
    internal static void Shortcut(Environment.SpecialFolder folder, bool create)
    {
        string path = ShortcutPath(folder);
        string target = Item(Root, "Presence.exe");
        if (!create && !File.Exists(path)) return;
        Type type = Type.GetTypeFromProgID("WScript.Shell");
        if (type == null) throw new InvalidOperationException("No se pudieron crear los accesos directos de Windows.");
        dynamic shell = Activator.CreateInstance(type);
        dynamic shortcut = shell.CreateShortcut(path);
        if (File.Exists(path) && !String.Equals((string)shortcut.TargetPath, target, StringComparison.OrdinalIgnoreCase))
            return; // A different app owns this shortcut.
        if (!create) { File.Delete(path); return; }
        shortcut.TargetPath = target;
        shortcut.WorkingDirectory = Root;
        shortcut.Description = "Presence - Discord Rich Presence";
        shortcut.IconLocation = target + ",0";
        shortcut.Save();
    }
    internal static void Register(bool desktop)
    {
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RegistryPath))
        {
            key.SetValue("DisplayName", "Presence");
            key.SetValue("DisplayVersion", BuildInfo.Version);
            key.SetValue("Publisher", "xmanusaddy");
            key.SetValue("InstallLocation", Root);
            key.SetValue("DisplayIcon", Item(Root, "Presence.exe") + ",0");
            key.SetValue("UninstallString", "\"" + Item(Root, "Uninstall.exe") + "\"");
            key.SetValue("URLInfoAbout", "https://github.com/xmanusaddy/discord-rpc-app");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
        Shortcut(Environment.SpecialFolder.Programs, true);
        Shortcut(Environment.SpecialFolder.DesktopDirectory, desktop);
    }
    internal static void Unregister()
    {
        Shortcut(Environment.SpecialFolder.Programs, false);
        Shortcut(Environment.SpecialFolder.DesktopDirectory, false);
        bool owned = false;
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RegistryPath))
            if (key != null) owned = String.Equals(key.GetValue("InstallLocation") as string, Root, StringComparison.OrdinalIgnoreCase);
        if (owned) Registry.CurrentUser.DeleteSubKeyTree(RegistryPath, false);
    }
}
