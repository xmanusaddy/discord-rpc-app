// Executed only at build time against fake configuration, not user data.
using System;
using System.IO;
using System.Linq;

internal static class MigrationTest
{
    private static void Check(bool ok, string message)
    {
        if (!ok) throw new InvalidOperationException(message);
    }

    private static int Main(string[] args)
    {
        try
        {
            string root = args[0];
            string source = Path.Combine(root, "source");
            string dist = Path.Combine(source, "dist");
            string target = Path.Combine(root, "installed-settings");
            Directory.CreateDirectory(dist);
            File.WriteAllText(Path.Combine(source, "package.json"), "{\"name\":\"discord-presence-local\"}");
            string file = Path.Combine(source, "data.json");
            File.WriteAllText(file, "{\"config\":{\"clientId\":\"SAMPLE\",\"clientSecret\":\"TEST_ONLY\"},\"draft\":{},\"presets\":[{\"name\":\"Example\"}]}");
            byte[] original = File.ReadAllBytes(file);
            Check(ConfigMigration.Discover(Path.Combine(dist, "Setup.exe")) == file, "Source configuration not detected");
            Check(ConfigMigration.ImportIfEmpty(file, target), "Import failed");
            string installed = Path.Combine(target, "data.json");
            Check(File.ReadAllBytes(installed).SequenceEqual(original), "Settings changed during import");
            Check(File.ReadAllBytes(file).SequenceEqual(original), "Source modified");
            string second = Path.Combine(root, "other.json");
            File.WriteAllText(second, "{\"config\":{},\"draft\":{},\"presets\":[]}");
            Check(!ConfigMigration.ImportIfEmpty(second, target), "Existing configuration was overwritten");
            Check(File.ReadAllBytes(installed).SequenceEqual(original), "Existing configuration changed");
            string invalid = Path.Combine(root, "invalid.json");
            File.WriteAllText(invalid, "{\"presets\":[]}");
            bool rejected = false;
            try { ConfigMigration.ImportIfEmpty(invalid, Path.Combine(root, "invalid-target")); }
            catch { rejected = true; }
            Check(rejected, "Invalid export accepted");
            return 0;
        }
        catch { return 1; }
    }
}
