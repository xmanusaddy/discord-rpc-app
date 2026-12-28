using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

internal static class ConfigMigration
{
    private const int MaxBytes = 8 * 1024 * 1024;

    private static Dictionary<string, object> ReadObject(byte[] bytes)
    {
        if (bytes.Length > MaxBytes) throw new IOException("El archivo de configuración es demasiado grande.");
        JavaScriptSerializer serializer = new JavaScriptSerializer { MaxJsonLength = MaxBytes };
        Dictionary<string, object> value = serializer.DeserializeObject(Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF')) as Dictionary<string, object>;
        if (value == null) throw new IOException("El archivo no contiene un objeto JSON.");
        return value;
    }

    private static byte[] ReadConfig(string source)
    {
        if (!File.Exists(source) || new FileInfo(source).Length > MaxBytes)
            throw new IOException("No se encontró una configuración válida de Presence.");
        byte[] bytes = File.ReadAllBytes(source);
        Dictionary<string, object> document = ReadObject(bytes);
        if (!document.ContainsKey("config") || !(document["config"] is Dictionary<string, object>) ||
            !document.ContainsKey("draft") || !(document["draft"] is Dictionary<string, object>) ||
            !document.ContainsKey("presets") || !(document["presets"] is IList))
            throw new IOException("Selecciona el data.json original de Presence, no una exportación de presets.");
        return bytes;
    }

    internal static void Validate(string source) { ReadConfig(source); }

    internal static string Discover(string executable)
    {
        string folder = Path.GetDirectoryName(executable);
        string parent = Directory.GetParent(folder) == null ? null : Directory.GetParent(folder).FullName;
        foreach (string candidate in new[] { folder, parent })
        {
            if (candidate == null) continue;
            try
            {
                string package = Path.Combine(candidate, "package.json");
                if (!File.Exists(package) || new FileInfo(package).Length > MaxBytes) continue;
                Dictionary<string, object> metadata = ReadObject(File.ReadAllBytes(package));
                if (!metadata.ContainsKey("name") || !Object.Equals(metadata["name"], "discord-presence-local")) continue;
                string source = Path.Combine(candidate, "data.json");
                Validate(source);
                return source;
            }
            catch { }
        }
        return null;
    }

    internal static bool ImportIfEmpty(string source, string directory)
    {
        if (String.IsNullOrWhiteSpace(source)) return false;
        string destination = Path.Combine(directory, "data.json");
        if (File.Exists(destination)) return false;
        byte[] bytes = ReadConfig(source);
        InstallPaths.NoReparse(directory);
        Directory.CreateDirectory(directory);
        string temporary = Path.Combine(directory, "data.json.import-" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            File.WriteAllBytes(temporary, bytes);
            // File.Move refuses to replace an existing destination: a new
            // or previously installed configuration can never be overwritten.
            try { File.Move(temporary, destination); return true; }
            catch (IOException) { if (File.Exists(destination)) return false; throw; }
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
}
