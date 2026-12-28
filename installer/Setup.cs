using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Setup
{
    private const string NodeVersion = "24.18.0";
    private const string NodeFolder = "node-v" + NodeVersion + "-win-x64";
    private const string NodeArchive = NodeFolder + ".zip";
    private const string NodeDist = "https://nodejs.org/dist/v" + NodeVersion + "/";

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--verify-payload")
        {
            try { ReadPayload(null); return 0; }
            catch { return 1; }
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (Mutex mutex = new Mutex(false, @"Local\Presence.Setup.xmanusaddy"))
        {
            if (!mutex.WaitOne(0))
            {
                MessageBox.Show("Ya hay una instalación o desinstalación en curso.", "Presence");
                return 1;
            }
            try { Application.Run(new SetupWindow()); return 0; }
            finally { mutex.ReleaseMutex(); }
        }
    }

    internal static string Install(bool desktop, string importSource, Action<string> status)
    {
        if (Directory.Exists(InstallPaths.Root))
            InstallPaths.RequireOwned(InstallPaths.Root);
        InstallPaths.RequireStopped();
        if (!String.IsNullOrWhiteSpace(importSource)) ConfigMigration.Validate(importSource);
        Directory.CreateDirectory(InstallPaths.Parent);
        InstallPaths.NoReparse(InstallPaths.Parent);
        string stage = Path.Combine(InstallPaths.Parent, "Presence.install-" + Guid.NewGuid().ToString("N"));
        string backup = Path.Combine(InstallPaths.Parent, "Presence.previous-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        File.WriteAllText(InstallPaths.Item(stage, InstallPaths.Marker), InstallPaths.Identity);
        try
        {
            status("Preparando los archivos de Presence…");
            ReadPayload(stage);
            GetRuntime(stage, status);
            status("Registrando Presence en Windows…");
            InstallPaths.RequireStopped();
            if (!String.IsNullOrWhiteSpace(importSource))
            {
                status("Conservando tu configuración y presets…");
                ConfigMigration.ImportIfEmpty(importSource, InstallPaths.Data);
            }
            bool moved = false;
            if (Directory.Exists(InstallPaths.Root))
            {
                InstallPaths.RequireOwned(InstallPaths.Root);
                Directory.Move(InstallPaths.Root, backup);
                moved = true;
            }
            try
            {
                Directory.Move(stage, InstallPaths.Root);
            }
            catch
            {
                if (moved) Directory.Move(backup, InstallPaths.Root);
                throw;
            }
            if (moved)
            {
                try { InstallPaths.RemovePayload(backup); }
                catch { /* preserve the previous installation rather than remove unknown files */ }
            }
            try { InstallPaths.Register(desktop); }
            catch (Exception error)
            {
                return "Presence está instalado, pero Windows no permitió registrar todos los accesos directos: " + error.Message +
                    "\nPuedes abrir Presence.exe desde " + InstallPaths.Root;
            }
            return null;
        }
        finally
        {
            if (Directory.Exists(stage))
            {
                try { InstallPaths.RemovePayload(stage); } catch { }
            }
        }
    }

    private static void ReadPayload(string destination)
    {
        using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Presence.Payload"))
        {
            if (resource == null) throw new IOException("El instalador está incompleto.");
            using (ZipArchive archive = new ZipArchive(resource, ZipArchiveMode.Read))
            {
                HashSet<string> seen = new HashSet<string>(StringComparer.Ordinal);
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (!InstallPaths.Payload.Contains(entry.FullName) || !seen.Add(entry.FullName))
                        throw new IOException("El paquete contiene un archivo inesperado.");
                    if (destination == null)
                    {
                        using (Stream input = entry.Open()) input.CopyTo(Stream.Null);
                    }
                    else
                    {
                        string file = InstallPaths.Item(destination, entry.FullName);
                        Directory.CreateDirectory(Path.GetDirectoryName(file));
                        using (Stream input = entry.Open())
                        using (FileStream output = File.Create(file))
                            input.CopyTo(output);
                    }
                }
                if (seen.Count != InstallPaths.Payload.Length)
                    throw new IOException("El paquete de Presence está incompleto.");
            }
        }
    }

    private static void GetRuntime(string stage, Action<string> status)
    {
        Directory.CreateDirectory(InstallPaths.Item(stage, "runtime"));
        if (Directory.Exists(InstallPaths.Root))
        {
            InstallPaths.RequireOwned(InstallPaths.Root);
            string installedVersion = InstallPaths.Item(InstallPaths.Root, "runtime/version.txt");
            if (File.Exists(installedVersion) &&
                File.ReadAllText(installedVersion).Trim() == NodeVersion &&
                InstallPaths.Runtime.All(f => File.Exists(InstallPaths.Item(InstallPaths.Root, f))))
            {
                status("Conservando el motor de Presence...");
                foreach (string file in InstallPaths.Runtime)
                {
                    string source = InstallPaths.Item(InstallPaths.Root, file);
                    InstallPaths.NoReparse(source);
                    File.Copy(source, InstallPaths.Item(stage, file));
                }
                return;
            }
        }
        // If the user already has a suitable official Node installation,
        // reuse it and avoid an unnecessary network download.
        if (InstallPaths.FindSystemNode() != null)
        {
            status("Utilizando Node.js instalado en Windows…");
            File.WriteAllText(InstallPaths.Item(stage, "runtime/version.txt"), "system");
            return;
        }
        string zip = InstallPaths.Item(stage, "runtime-download.zip");
        status("Descargando Node.js desde nodejs.org…");
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        using (WebClient client = new RuntimeClient())
        {
            string sums = client.DownloadString(NodeDist + "SHASUMS256.txt");
            string expected = null;
            foreach (string line in sums.Split('\n'))
            {
                string[] parts = line.Trim().Split((char[])null, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 2 && parts[1].TrimStart('*') == NodeArchive) { expected = parts[0]; break; }
            }
            if (expected == null || expected.Length != 64)
                throw new IOException("No se encontró la suma de verificación del motor.");
            client.DownloadFile(NodeDist + NodeArchive, zip);
            status("Verificando la descarga…");
            using (SHA256 sha = SHA256.Create())
            using (FileStream input = File.OpenRead(zip))
            {
                string actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
                if (!String.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("La suma SHA-256 del motor no coincide. No se instalará el archivo.");
            }
        }
        using (ZipArchive archive = ZipFile.OpenRead(zip))
        {
            ExtractRuntime(archive, "node.exe", InstallPaths.Item(stage, "runtime/node.exe"));
            ExtractRuntime(archive, "LICENSE", InstallPaths.Item(stage, "runtime/LICENSE"));
        }
        File.WriteAllText(InstallPaths.Item(stage, "runtime/version.txt"), NodeVersion);
        File.Delete(zip);
    }
    private static void ExtractRuntime(ZipArchive archive, string name, string output)
    {
        ZipArchiveEntry entry = archive.GetEntry(NodeFolder + "/" + name);
        if (entry == null) throw new IOException("El ZIP oficial no contiene " + name + ".");
        using (Stream input = entry.Open())
        using (FileStream file = File.Create(output)) input.CopyTo(file);
    }

    private sealed class RuntimeClient : WebClient
    {
        protected override WebRequest GetWebRequest(Uri address)
        {
            WebRequest request = base.GetWebRequest(address);
            request.Timeout = 60000;
            HttpWebRequest http = request as HttpWebRequest;
            if (http != null)
            {
                http.ReadWriteTimeout = 60000;
                http.AllowAutoRedirect = false;
            }
            return request;
        }
    }

    private sealed class SetupWindow : Form
    {
        private readonly Label title = new Label();
        private readonly Label status = new Label();
        private readonly CheckBox desktop = new CheckBox();
        private readonly CheckBox keepConfig = new CheckBox();
        private readonly Button browseConfig = new Button();
        private readonly Button install = new Button();
        private readonly Button close = new Button();
        private readonly ProgressBar progress = new ProgressBar();
        private bool busy;
        private bool installed;
        private string selectedConfig;

        internal SetupWindow()
        {
            Text = "Instalar Presence";
            Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(490, 390);
            MinimumSize = new Size(490, 390);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 10);
            BackColor = Color.FromArgb(16, 20, 21);
            ForeColor = Color.WhiteSmoke;
            title.Text = "Presence";
            title.Font = new Font("Segoe UI", 27, FontStyle.Bold);
            title.SetBounds(27, 19, 430, 52);
            Label tagline = new Label { Text = "Discord Rich Presence  •  " + BuildInfo.Version, ForeColor = Color.FromArgb(180, 192, 190), AutoSize = false };
            tagline.SetBounds(30, 74, 430, 28);
            status.Text = "Instala Presence para personalizar tu actividad de Discord. Si ya tienes Node.js, se reutilizará; si no, se descargará automáticamente.";
            status.SetBounds(30, 116, 430, 72);
            desktop.Text = "Crear un acceso directo en el escritorio";
            desktop.Checked = true;
            desktop.SetBounds(30, 192, 430, 28);
            bool existing = File.Exists(Path.Combine(InstallPaths.Data, "data.json"));
            selectedConfig = existing ? null : ConfigMigration.Discover(Application.ExecutablePath);
            keepConfig.Text = existing ? "Conservar configuración instalada" :
                (selectedConfig != null ? "Conservar mi configuración anterior" : "Importar configuración anterior");
            keepConfig.Checked = existing || selectedConfig != null;
            keepConfig.Enabled = !existing && selectedConfig != null;
            keepConfig.SetBounds(30, 225, 430, 28);
            browseConfig.Text = selectedConfig != null ? "Cambiar archivo data.json" : "Seleccionar archivo data.json";
            browseConfig.Enabled = !existing;
            browseConfig.SetBounds(30, 258, 430, 31);
            browseConfig.FlatStyle = FlatStyle.Flat;
            browseConfig.BackColor = Color.FromArgb(42, 52, 54);
            browseConfig.ForeColor = Color.WhiteSmoke;
            browseConfig.Click += (s, e) =>
            {
                using (OpenFileDialog dialog = new OpenFileDialog())
                {
                    dialog.Title = "Seleccionar la configuración anterior de Presence";
                    dialog.Filter = "Configuración de Presence (data.json)|data.json|JSON (*.json)|*.json";
                    dialog.CheckFileExists = true;
                    if (dialog.ShowDialog(this) != DialogResult.OK) return;
                    try
                    {
                        ConfigMigration.Validate(dialog.FileName);
                        selectedConfig = dialog.FileName;
                        keepConfig.Text = "Conservar mi configuración anterior";
                        keepConfig.Enabled = true;
                        keepConfig.Checked = true;
                        browseConfig.Text = "Cambiar archivo data.json";
                    }
                    catch (Exception) { MessageBox.Show("Selecciona el data.json original de Presence.", "Presence", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
                }
            };
            progress.SetBounds(30, 310, 430, 12);
            progress.Style = ProgressBarStyle.Marquee;
            progress.Visible = false;
            install.Text = "Instalar";
            install.SetBounds(316, 335, 144, 36);
            install.FlatStyle = FlatStyle.Flat;
            install.FlatAppearance.BorderSize = 0;
            install.BackColor = Color.FromArgb(99, 216, 181);
            install.ForeColor = Color.FromArgb(16, 20, 21);
            close.Text = "Cancelar";
            close.SetBounds(199, 335, 108, 36);
            close.FlatStyle = FlatStyle.Flat;
            close.BackColor = Color.FromArgb(42, 52, 54);
            close.ForeColor = Color.WhiteSmoke;
            Controls.AddRange(new Control[] { title, tagline, status, desktop, keepConfig, browseConfig, progress, install, close });
            AcceptButton = install;
            CancelButton = close;
            close.Click += (s, e) => Close();
            install.Click += async (s, e) =>
            {
                if (installed)
                {
                    try
                    {
                        Process.Start(InstallPaths.Item(InstallPaths.Root, "Presence.exe"));
                        Close();
                    }
                    catch (Exception error) { MessageBox.Show(error.Message, "Presence"); }
                    return;
                }
                busy = true; install.Enabled = false; close.Enabled = false; desktop.Enabled = false; progress.Visible = true;
                keepConfig.Enabled = false; browseConfig.Enabled = false;
                try
                {
                    bool createDesktop = desktop.Checked;
                    string importSource = keepConfig.Checked ? selectedConfig : null;
                    string warning = await Task.Run(() => Install(createDesktop, importSource, message =>
                        BeginInvoke(new Action(() => { status.Text = message; }))));
                    installed = true;
                    title.Text = "¡Todo listo!";
                    status.Text = warning ?? "Presence está instalado. Puedes abrirlo desde el menú Inicio o desde tu acceso directo.";
                    install.Text = "Abrir Presence";
                    close.Text = "Cerrar";
                    desktop.Visible = false;
                    keepConfig.Visible = false;
                    browseConfig.Visible = false;
                    if (warning != null) MessageBox.Show(warning, "Presence", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
                catch (Exception error)
                {
                    status.Text = "No se pudo completar la instalación. Revisa tu conexión o cierra Presence e inténtalo otra vez.";
                    MessageBox.Show(error.Message, "Presence", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    desktop.Enabled = true;
                    keepConfig.Enabled = !existing && selectedConfig != null;
                    browseConfig.Enabled = !existing;
                }
                finally { busy = false; install.Enabled = true; close.Enabled = true; progress.Visible = false; }
            };
            FormClosing += (s, e) => { if (busy) e.Cancel = true; };
        }
    }
}
