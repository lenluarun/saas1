// Standalone OGD console for the preview. No downloaded scripts or password prompts.
using System;
using System.IO;
using System.Reflection;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;

class WorkspaceCli {
#if LOCAL_STAGE
    const string Product = "Lenlu BM Local Test";
    const string Shortcut = "Lenlu BM (Local Test)";
#else
    const string Product = "Lenlu BM Preview";
    const string Shortcut = "Lenlu BM (Preview)";
#endif
    static readonly Assembly Bundle = Assembly.GetExecutingAssembly();
    static readonly string Home = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Programs", "Lenlu Groups", Product);
    static readonly string[] Items = {
        "Install or update Lenlu BM", "Repair this version", "Open workspace",
        "Uninstall preview", "Exit"
    };
    static string Read(string name) {
        using (var stream = Bundle.GetManifestResourceStream(name))
        using (var reader = new StreamReader(stream)) return reader.ReadToEnd().TrimEnd();
    }
    static string Digest(Stream data) {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "");
    }
    static void Header() {
        Console.ForegroundColor = ConsoleColor.Cyan;
        Console.WriteLine("\n   OGD   /   LENLU GROUPS\n");
        Console.WriteLine(Read("Logo"));
        Console.WriteLine("   " + Shortcut);
        Console.ForegroundColor = ConsoleColor.White;
        Console.WriteLine("\n   LENLU BM   /   Windows x64   /   " + Read("Version") + "\n");
        Console.ResetColor();
    }
    static int Menu() {
        int current = 0;
        while (true) {
            if (!Console.IsInputRedirected && !Console.IsOutputRedirected) Console.Clear();
            Header();
            for (int i=0;i<Items.Length;i++) {
                if (i==current) {Console.BackgroundColor=ConsoleColor.DarkBlue; Console.ForegroundColor=ConsoleColor.White;}
                Console.WriteLine("   " + (i+1) + "   " + Items[i].PadRight(34));
                Console.ResetColor();
            }
            Console.WriteLine("\n   Up / Down   Enter   1-5   Q to exit");
            if (Console.IsInputRedirected) {
                int n;
                return Int32.TryParse(Console.ReadLine(),out n) && n>=1 && n<=5 ? n-1 : 4;
            }
            var key=Console.ReadKey(true).Key;
            if(key==ConsoleKey.UpArrow) current=(current+4)%5;
            if(key==ConsoleKey.DownArrow) current=(current+1)%5;
            if(key==ConsoleKey.Enter) return current;
            if(key==ConsoleKey.Escape || key==ConsoleKey.Q) return 4;
            int code=(int)key-(int)ConsoleKey.D1;
            if(code>=0 && code<5)return code;
        }
    }
    static int Run(string[] args) {
        bool verify=args.Length==1 && args[0]=="--check";
        if (args.Length>0 && !verify) throw new ArgumentException("Use --check or run without arguments.");
        int choice=verify ? 0 : Menu();
        if (choice==4) return 0;
        if (choice==2 || choice==3) {
            string app=Path.Combine(Home,choice==2?"LenluBM.exe":"unins000.exe");
            if(!File.Exists(app))throw new IOException("Preview not installed. Choose Install first.");
            var launch=new ProcessStartInfo(app){WorkingDirectory=Home,UseShellExecute=false};
            using(var process=Process.Start(launch)){
                if(choice==2)return 0;
                process.WaitForExit();return process.ExitCode;
            }
        }
        using(var data=Bundle.GetManifestResourceStream("Setup")) {
            if (Digest(data)!=Read("Checksum"))throw new InvalidDataException("Installer integrity check failed.");
            if(verify){Header();Console.WriteLine("   Setup integrity verified.");return 0;}
            Console.WriteLine("\n"+Read("License")+"\n");
            Console.Write("   Accept these terms and install for your account? [y/N] ");
            if (!String.Equals(Console.ReadLine(),"y",StringComparison.OrdinalIgnoreCase)) return 2;
            string dir=Path.Combine(Path.GetTempPath(),"LenluBM-"+Guid.NewGuid().ToString("N"));
            string setup=Path.Combine(dir,"Setup.exe");
            Directory.CreateDirectory(dir);
            try {
                data.Position=0;
                using(var file=new FileStream(setup,FileMode.CreateNew,FileAccess.Write)) data.CopyTo(file);
                using(var file=File.OpenRead(setup)) {
                    if(Digest(file)!=Read("Checksum"))throw new IOException("Incomplete setup file.");
                    string accepted;
                    using(var terms=Bundle.GetManifestResourceStream("License"))accepted=Digest(terms);
                    Console.WriteLine("   Verifying and installing the workspace...");
                    var info=new ProcessStartInfo(setup,"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /AcceptLicense="+accepted) {
                        WorkingDirectory=dir,UseShellExecute=false
                    };
                    using(var child=Process.Start(info)){
                        child.WaitForExit();
                        if(child.ExitCode!=0)throw new IOException("Setup failed ("+child.ExitCode+"). Close Lenlu BM and check the release version.");
                    }
                }
                Console.WriteLine("   Installed. Open " + Shortcut + " from Start to sign in.");
            } finally {File.Delete(setup); Directory.Delete(dir);}
        }
        return 0;
    }
    public static int Main(string[] args) {
        int result=1;
        try { result=Run(args); }
        catch(Exception ex){Console.Error.WriteLine("   "+ex.Message);}
        finally { Console.ResetColor(); }
        if(args.Length==0 && !Console.IsInputRedirected) {
            Console.WriteLine("\n   Press Enter to close.");Console.ReadLine();
        }
        return result;
    }
}
