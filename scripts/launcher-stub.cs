using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("BPAG Launcher")]
[assembly: AssemblyProduct("BPAG Launcher")]
[assembly: AssemblyDescription("BPAG Launcher - Built-in LarpCity Game Launcher")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

internal static class Program
{
    private const string DefaultWorkspaceDir = @"C:\Users\Administrator\.gemini\antigravity\scratch\game-launcher";

    [STAThread]
    private static int Main(string[] args)
    {
        string exeDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
        string appDir = ResolveAppDirectory(exeDir);

        if (string.IsNullOrEmpty(appDir))
        {
            MessageBox.Show(
                "ไม่พบไฟล์รันเชอร์ (node_modules\\electron\\dist\\electron.exe และ src\\main\\main.js)\n\n" +
                "กรุณาวางไฟล์ BPAG Launcher.exe ไว้ในโฟลเดอร์ตัวรันเชอร์ หรือสร้างเป็น Shortcut จากโฟลเดอร์ต้นฉบับ",
                "BPAG Launcher",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return 1;
        }

        string electronExe = Path.Combine(appDir, "node_modules", "electron", "dist", "electron.exe");
        var psi = new ProcessStartInfo
        {
            FileName = electronExe,
            Arguments = BuildArguments(args),
            WorkingDirectory = appDir,
            UseShellExecute = false
        };

        // Ensure ELECTRON_RUN_AS_NODE does not force Electron into plain Node mode
        if (psi.EnvironmentVariables.ContainsKey("ELECTRON_RUN_AS_NODE"))
        {
            psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        }

        try
        {
            Process.Start(psi);
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "ไม่สามารถเปิด BPAG Launcher ได้:\n" + ex.Message,
                "BPAG Launcher",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return 1;
        }
    }

    private static string ResolveAppDirectory(string exeDir)
    {
        string[] candidates = new[]
        {
            exeDir,
            DefaultWorkspaceDir
        };

        foreach (string dir in candidates)
        {
            if (string.IsNullOrEmpty(dir)) continue;
            string electronExe = Path.Combine(dir, "node_modules", "electron", "dist", "electron.exe");
            string mainJs = Path.Combine(dir, "src", "main", "main.js");
            if (File.Exists(electronExe) && File.Exists(mainJs))
            {
                return dir;
            }
        }

        return null;
    }

    private static string BuildArguments(string[] args)
    {
        var sb = new StringBuilder(".");
        if (args != null)
        {
            foreach (string arg in args)
            {
                if (string.IsNullOrEmpty(arg)) continue;
                sb.Append(' ');
                sb.Append('"').Append(arg.Replace("\"", "\\\"")).Append('"');
            }
        }
        return sb.ToString();
    }
}
