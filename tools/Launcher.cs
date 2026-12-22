using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("MADE IN AI")]
[assembly: AssemblyProduct("MADE IN AI")]
[assembly: AssemblyVersion("0.6.0.0")]

class Launcher {
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static readonly string Runtime = Path.Combine(Root, @"node_modules\electron\dist\electron.exe");
    static readonly string Log = Path.Combine(Root, "startup.log");
    static void Record(string message) {
        try { File.AppendAllText(Log, DateTime.Now.ToString("s")+" "+message+Environment.NewLine); } catch {}
    }
    static bool ExistingWindow() {
        foreach (var other in Process.GetProcessesByName("electron")) {
            using (other) {
                try {
                    if (other.MainWindowHandle != IntPtr.Zero && other.MainWindowTitle.StartsWith("MADE IN AI", StringComparison.OrdinalIgnoreCase)) return true;
                } catch {}
            }
        }
        return false;
    }
    static string Launch(bool software) {
        var args = "--enable-logging=file --log-file=\"" + Path.Combine(Root,"electron-startup.log") + "\" ";
        if (software) args += "--disable-gpu ";
        var info = new ProcessStartInfo(Runtime, args + ".") { WorkingDirectory=Root, UseShellExecute=false };
        foreach(var key in new[]{"ELECTRON_RUN_AS_NODE","ELECTRON_NO_ASAR","VITE_DEV_SERVER_URL","NODE_OPTIONS"}) info.EnvironmentVariables.Remove(key);
        Record(software ? "Trying software rendering" : "Opening app");
        using (var child = Process.Start(info)) {
            var timer = Stopwatch.StartNew();
            while (timer.ElapsedMilliseconds < 30000) {
                if (child.WaitForExit(200)) {
                    if (child.ExitCode==0 && ExistingWindow()) return null;
                    return "Electron exited with code 0x" + child.ExitCode.ToString("X8");
                }
                child.Refresh();
                if (child.MainWindowHandle!=IntPtr.Zero && child.MainWindowTitle.StartsWith("MADE IN AI",StringComparison.OrdinalIgnoreCase)) {
                    if (!child.WaitForExit(900)) return null;
                    return "Window closed during startup";
                }
            }
            throw new TimeoutException("No application window appeared within 30 seconds.");
        }
    }
    [STAThread]
    static int Main(string[] args) {
        try {
            foreach(string file in new[]{Runtime,"main.js","package.json",@"dist\renderer\index.html"}) {
                if(!File.Exists(Path.Combine(Root,file))) throw new FileNotFoundException("Missing file: "+file);
            }
            string failure = Launch(false);
            if(failure!=null) {
                Record(failure);
                failure=Launch(true);
            }
            if(failure!=null) throw new Exception(failure);
            Record("Window opened");
            return 0;
        } catch(Exception e) {
            Record(e.Message);
            if(Array.IndexOf(args,"--from-setup")<0)
                MessageBox.Show(e.Message + "\n\nStartup log:\n" + Log,"MADE IN AI",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
