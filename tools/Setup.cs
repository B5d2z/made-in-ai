using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("MADE IN AI Setup")]
[assembly: AssemblyProduct("MADE IN AI")]
[assembly: AssemblyVersion("0.7.0.0")]

class Setup : Form {
    readonly Label status = new Label();
    readonly CheckBox gpu = new CheckBox();
    readonly Button next = new Button();
    readonly Panel progress = new Panel();
    readonly Button browse = new Button();
    readonly TextBox location = new TextBox();
    string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "MADE IN AI");
    readonly Color silver = Color.FromArgb(232,234,243);
    readonly Color muted = Color.FromArgb(171,177,198);
    bool working, ready, extracted;
    readonly string log = Path.Combine(Path.GetTempPath(), "MadeInAI-setup-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".log");
    Label TextAt(string text, int x, int y, int w, int h, float size, Color color) {
        var item = new Label { Text=text, Left=x, Top=y, Width=w, Height=h, ForeColor=color, Font=new Font("Segoe UI",size), AutoEllipsis=true };
        Controls.Add(item);
        return item;
    }
    public Setup() {
        Text="MADE IN AI   •   Setup";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;
        ClientSize=new Size(660,488);
        Font=new Font("Segoe UI",10);
        BackColor=Color.FromArgb(11,13,20);
        ForeColor=silver;
        Controls.Add(new PictureBox { Image=Icon.ToBitmap(), Left=36,Top=30, Width=56,Height=56, SizeMode=PictureBoxSizeMode.Zoom });
        TextAt("MADE IN AI",108,30,390,30,16,silver);
        TextAt("Build your AI. Teach it. Own it.",109,61,390,27,10,muted);
        TextAt("WINDOWS    /    0.7.0",472,43,165,28,9,muted);
        TextAt("Set up your local AI workspace",36,111,600,50,22,silver);
        TextAt("Requires Node.js 22.12+ and Python 3.11–3.14. Setup downloads the runtime and training libraries. Allow several GB of free space.",38,169,590,58,10,muted);
        gpu.Text="Install NVIDIA CUDA support (larger download)";
        gpu.SetBounds(38,222,580,34);
        Controls.Add(gpu);
        TextAt("INSTALL LOCATION",38,274,510,19,8,muted);
        location.SetBounds(38,297,470,32);
        location.Text=root;
        location.BackColor=Color.FromArgb(30,33,46);
        location.ForeColor=silver;
        location.Font=new Font("Segoe UI",11);
        location.BorderStyle=BorderStyle.FixedSingle;
        Controls.Add(location);
        browse.SetBounds(516,294,106,34);
        browse.Text="Browse…";
        browse.FlatStyle=FlatStyle.Flat;
        browse.FlatAppearance.BorderColor=Color.FromArgb(82,80,105);
        browse.Click+=(sender,args)=>{
            using(var picker=new FolderBrowserDialog()) {
                picker.Description="Select an empty installation folder or create one. A non-empty parent will get a MADE IN AI subfolder.";
                picker.RootFolder=Environment.SpecialFolder.Desktop;
                picker.ShowNewFolderButton=true;
                if(Directory.Exists(location.Text)) picker.SelectedPath=location.Text;
                if(picker.ShowDialog(this)==DialogResult.OK) {
                    try {
                        var path=picker.SelectedPath;
                        location.Text=Path.GetPathRoot(path)==path || Directory.EnumerateFileSystemEntries(path).Any() ? Path.Combine(path,"MADE IN AI") : path;
                        location.SelectionStart=location.Text.Length;
                        location.ScrollToCaret();
                    } catch(Exception ex) { status.Text=ex.Message; }
                }
            }
        };
        Controls.Add(browse);
        var track=new Panel {Left=38,Top=341, Width=584,Height=5,BackColor=Color.FromArgb(43,46,60)};
        progress.BackColor=Color.FromArgb(177,156,255);
        progress.SetBounds(0,0,0,5);
        track.Controls.Add(progress);
        Controls.Add(track);
        status.SetBounds(38,367,398,109);
        status.Text="Choose a new or empty folder. A desktop shortcut will be created.";
        status.ForeColor=muted;
        Controls.Add(status);
        next.SetBounds(454,371,168,48);
        next.FlatStyle=FlatStyle.Flat;
        next.FlatAppearance.BorderSize=0;
        next.Text="Install";
        next.ForeColor=BackColor;
        next.BackColor=silver;
        next.Click+=Install;
        Controls.Add(next);
        FormClosing+=(s,e)=>{ if(working) e.Cancel=true; };
        AcceptButton=next;
    }
    static string InstallPath(string input) {
        string path=Environment.ExpandEnvironmentVariables(input.Trim().Trim('"'));
        if(path.Length<3 || !Char.IsLetter(path[0]) || path[1]!=':' || (path[2]!='\\' && path[2]!='/') || path.Substring(2).Contains(":"))
            throw new ArgumentException("Enter a full local path, for example D:\\Apps\\MADE IN AI.");
        string full=Path.GetFullPath(path).TrimEnd('\\');
        if(full.Length<=2 || File.Exists(full)) throw new ArgumentException("Select a folder inside the drive.");
        if(Directory.Exists(full) && Directory.EnumerateFileSystemEntries(full).Any())
            throw new IOException("This folder is not empty. Choose a new folder or update your existing app from Settings.");
        return full;
    }
    static void Extract(string folder) {
        Directory.CreateDirectory(folder);
        using (var zip = new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("source.zip"))) {
            foreach(var item in zip.Entries) {
                if(item.Name.Length==0) continue;
                var dest=Path.GetFullPath(Path.Combine(folder,item.FullName));
                if(!dest.StartsWith(Path.GetFullPath(folder)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                item.ExtractToFile(dest,false);
            }
        }
        using(var data=Assembly.GetExecutingAssembly().GetManifestResourceStream("launcher.exe"))
        using(var file=File.Open(Path.Combine(folder,"MADE IN AI.exe"),FileMode.CreateNew, FileAccess.Write))
            data.CopyTo(file);
    }
    void Step(string name, int pct) {
        Invoke((Action)(()=>{ status.Text=name; progress.Width=584*pct/100; }));
    }
    void Run(string exe, string args) {
        var info=new ProcessStartInfo(exe,args) { WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true,RedirectStandardOutput=true };
        using(var p=Process.Start(info)) {
            var errors=p.StandardError.ReadToEndAsync();
            var output=p.StandardOutput.ReadToEndAsync();
            p.WaitForExit();
            File.AppendAllText(log,output.Result+Environment.NewLine+errors.Result);
            if(p.ExitCode!=0) throw new Exception("Step failed. See " + log);
        }
    }
    void Prepare(bool cuda) {
        if(!extracted) {
            InstallPath(root);
            Step("Checking Node.js and Python…",3);
            Directory.CreateDirectory(root);
            Run("node.exe","--version");
            Run("python.exe","--version");
            Step("Unpacking MADE IN AI…",8);
            Extract(root);
            extracted=true;
        }
        Step("Installing app packages…",15);
        Run("cmd.exe","/d /c npm ci --include=dev --no-fund");
        Step("Downloading Electron…",29);
        Run("cmd.exe","/d /c npm run setup");
        Step("Preparing the local Python environment…",43);
        Run("python.exe","-m venv .venv");
        var python=Path.Combine(root,@".venv\Scripts\python.exe");
        Step("Downloading PyTorch. This step can take several minutes.",53);
        Run(python,"-m pip install torch torchvision"+(cuda?" --index-url https://download.pytorch.org/whl/cu126":""));
        Step("Installing training and media libraries…",72);
        Run(python,@"-m pip install -r backend\requirements.txt");
        Run(python,"-c \"import torch, torchvision, soundfile, PIL\"");
        File.WriteAllText(Path.Combine(root,@".venv\.ready"),"ok");
        Step("Building the interface…",88);
        Run("cmd.exe","/d /c npm run build");
        foreach(var name in new[]{@"node_modules\electron\dist\electron.exe",@"dist\renderer\index.html","MADE IN AI.exe"})
            if(!File.Exists(Path.Combine(root,name))) throw new IOException("Missing "+name+". Click Retry.");
        Step("Creating your shortcut…",97);
        Run("powershell.exe",@"-NoProfile -ExecutionPolicy Bypass -File tools\desktop-shortcut.ps1");
        Step("Your workspace is ready.",100);
    }
    async void Install(object sender,EventArgs ev) {
        working=true;
        next.Enabled=gpu.Enabled=browse.Enabled=location.Enabled=false;
        try {
            if(ready) {
                status.Text="Waiting for the MADE IN AI window…";
                next.Text="Opening…";
                var exit=await Task.Run(()=>{
                    var info=new ProcessStartInfo(Path.Combine(root,"MADE IN AI.exe"),"--from-setup") { WorkingDirectory=root,UseShellExecute=false };
                    using(var app=Process.Start(info)) {
                        app.WaitForExit();
                        return app.ExitCode;
                    }
                });
                if(exit!=0) throw new Exception("Could not open the app. See "+Path.Combine(root,"startup.log"));
                working=false;
                Close();
                return;
            }
            if(!extracted) {
                root=InstallPath(location.Text);
                location.Text=root;
            }
            bool cuda=gpu.Checked;
            await Task.Run(()=>Prepare(cuda));
            ready=true;
            next.Text="Open MADE IN AI";
        } catch(Exception ex) {
            status.Text=ex.Message;
            next.Text=ready ? "Retry opening" : "Retry";
            if(!ready) gpu.Enabled=true;
            if(!extracted) browse.Enabled=location.Enabled=true;
        } finally {
            working=false;
            if(!IsDisposed) next.Enabled=true;
        }
    }
    [STAThread]
    static int Main(string[] args) {
        if(args.Length==1 && args[0]=="--verify") {
            var folder=Path.Combine(Path.GetTempPath(),"MIA-verify-"+Guid.NewGuid().ToString("N"));
            folder=Path.Combine(folder,"Test path مسار");
            if(InstallPath(folder+"\\")!=folder) return 2;
            Extract(folder);
            try { InstallPath(folder); return 3; } catch(IOException) {}
            try { InstallPath(@"C:\"); return 4; } catch(ArgumentException) {}
            if(!File.Exists(Path.Combine(folder,"MADE IN AI.exe"))) return 5;
            return File.Exists(Path.Combine(folder,@"backend\media_training.py")) && File.Exists(Path.Combine(folder,"package.json")) ? 0 : 1;
        }
        Application.EnableVisualStyles();
        Application.Run(new Setup());
        return 0;
    }
}
