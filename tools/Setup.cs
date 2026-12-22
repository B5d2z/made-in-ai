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
[assembly: AssemblyVersion("0.5.0.0")]

class Setup : Form {
    readonly Label status = new Label();
    readonly CheckBox gpu = new CheckBox();
    readonly Button next = new Button();
    readonly Panel progress = new Panel();
    readonly string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "MADE IN AI");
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
        ClientSize=new Size(660,465);
        Font=new Font("Segoe UI",10);
        BackColor=Color.FromArgb(11,13,20);
        ForeColor=silver;
        Controls.Add(new PictureBox { Image=Icon.ToBitmap(), Left=36,Top=30, Width=56,Height=56, SizeMode=PictureBoxSizeMode.Zoom });
        TextAt("MADE IN AI",108,30,390,30,16,silver);
        TextAt("Build your AI. Teach it. Own it.",109,61,390,27,10,muted);
        TextAt("WINDOWS    /    0.5.0",472,43,165,28,9,muted);
        TextAt("Set up your local AI workspace",36,111,600,50,22,silver);
        TextAt("Requires Node.js 22.12+ and Python 3.11–3.14. Setup downloads the runtime and training libraries. Allow several GB of free space.",38,169,590,58,10,muted);
        gpu.Text="Install NVIDIA CUDA support (larger download)";
        gpu.SetBounds(38,222,580,34);
        Controls.Add(gpu);
        TextAt("INSTALL LOCATION",38,274,510,19,8,muted);
        TextAt(root,38,298,584,28,10,silver);
        var track=new Panel {Left=38,Top=341, Width=584,Height=5,BackColor=Color.FromArgb(43,46,60)};
        progress.BackColor=Color.FromArgb(177,156,255);
        progress.SetBounds(0,0,0,5);
        track.Controls.Add(progress);
        Controls.Add(track);
        status.SetBounds(38,367,398,85);
        status.Text="Installs for this Windows account and creates a desktop shortcut.";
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
            if(Directory.Exists(root) && Directory.EnumerateFileSystemEntries(root).Any()) throw new Exception("The install folder is in use. Update from Settings in your existing copy.");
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
        File.WriteAllText(Path.Combine(root,@".venv\.ready"),"ok");
        Step("Building the interface…",88);
        Run("cmd.exe","/d /c npm run build");
        Step("Creating your shortcut…",97);
        Run("powershell.exe",@"-NoProfile -ExecutionPolicy Bypass -File tools\desktop-shortcut.ps1");
        Step("Your workspace is ready.",100);
    }
    async void Install(object sender,EventArgs ev) {
        if(ready) {
            Process.Start(new ProcessStartInfo(Path.Combine(root,@"node_modules\electron\dist\electron.exe"),"\""+root+"\""){WorkingDirectory=root});
            Close();
            return;
        }
        working=true; next.Enabled=gpu.Enabled=false;
        bool cuda=gpu.Checked;
        try {
            await Task.Run(()=>Prepare(cuda));
            ready=true;
            next.Text="Open MADE IN AI";
        } catch(Exception e) {
            status.Text=e.Message;
            next.Text="Retry";
            gpu.Enabled=true;
        } finally { working=false; next.Enabled=true; }
    }
    [STAThread]
    static int Main(string[] args) {
        if(args.Length==1 && args[0]=="--verify") {
            var folder=Path.Combine(Path.GetTempPath(),"MIA-verify-"+Guid.NewGuid().ToString("N"));
            Extract(folder);
            return File.Exists(Path.Combine(folder,@"backend\media_training.py")) && File.Exists(Path.Combine(folder,"package.json")) ? 0 : 1;
        }
        Application.EnableVisualStyles();
        Application.Run(new Setup());
        return 0;
    }
}
