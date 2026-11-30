using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// Physical input is never generated. All test HWNDs share a fresh, inactive desktop.
internal class SignalActivationProbe : Form {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct StartupInfo { public int cb;public string reserved,desktop,title;public int x,y,width,height,xChars,yChars,fill,flags;public short show,reservedSize;public IntPtr reserved2,input,output,error; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process,thread;public int pid,tid; }
    [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr mode,uint flags,uint access,IntPtr security);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string exe,StringBuilder cmd,IntPtr process,IntPtr thread,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfo startup,out ProcessInfo info);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint ms);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr handle,out uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint tid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h,int index,StringBuilder value,int bytes,out int size);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetFocus();
    [DllImport("user32.dll")] static extern IntPtr SetActiveWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetActiveWindow();
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint command);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr h,int index,IntPtr value);
    [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr h);
    [DllImport("imm32.dll")] static extern IntPtr ImmGetContext(IntPtr h);
    [DllImport("imm32.dll")] static extern bool ImmReleaseContext(IntPtr h,IntPtr context);
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    const string Prefix="FlymeActivationTest";
    int activations,deactivations;
    protected override void WndProc(ref Message message) {
        if(message.Msg==6){if((message.WParam.ToInt64()&65535)==0)deactivations++;else activations++;}
        base.WndProc(ref message);
    }
    static int LaunchDesktop(string[] args) {
        string name=Prefix+Guid.NewGuid().ToString("N");
        IntPtr desktop=CreateDesktop(name,IntPtr.Zero,IntPtr.Zero,0,0x1ff,IntPtr.Zero);
        if(desktop==IntPtr.Zero)throw new Win32Exception();
        try {
            var si=new StartupInfo();si.cb=Marshal.SizeOf(typeof(StartupInfo));si.desktop=@"winsta0\"+name;
            string[] childArgs=args.Skip(1).ToArray();var command=new StringBuilder(String.Join(" ",childArgs.Select(s=>"\""+s+"\"")));
            ProcessInfo pi;
            if(!CreateProcess(childArgs[0],command,IntPtr.Zero,IntPtr.Zero,false,0x08000000,IntPtr.Zero,null,ref si,out pi))throw new Win32Exception();
            CloseHandle(pi.thread);
            try {WaitForSingleObject(pi.process,UInt32.MaxValue);uint status;if(!GetExitCodeProcess(pi.process,out status))throw new Win32Exception();return (int)status;}
            finally {CloseHandle(pi.process);}
        } finally {CloseDesktop(desktop);}
    }
    static void Reply(object value) { Console.WriteLine(Json.Serialize(value)); }
    [STAThread] public static int Main(string[] args) {
        if(args[0]=="desktop")return LaunchDesktop(args);
        var desktop=new StringBuilder(256);int required;
        if(!GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),2,desktop,512,out required)||!desktop.ToString().StartsWith(Prefix))throw new InvalidOperationException("Must run on the private test desktop");
        if(args[0]=="inspect"){
            IntPtr h=new IntPtr(Int64.Parse(args[1]));uint pid;
            if(GetWindowThreadProcessId(h,out pid)==0||pid!=UInt32.Parse(args[2]))throw new InvalidOperationException("Unexpected test window");
            var ime=ImmGetDefaultIMEWnd(h);
            Reply(new {ime=ime.ToInt64(),imeOwner=GetWindow(ime,4).ToInt64(),root=GetParent(GetParent(h)).ToInt64()});
            return 0;
        }
        using(var main=new SignalActivationProbe())using(var alternate=new SignalActivationProbe())using(var editor=new TextBox()) {
            if(args[0]=="client")main.Controls.Add(editor);
            IntPtr h=main.Handle,other=alternate.Handle,input=args[0]=="client"?editor.Handle:IntPtr.Zero;
            if(args[0]=="host"){ShowWindow(h,4);ShowWindow(other,4);}
            Reply(new {window=h.ToInt64(),other=other.ToInt64()});
            var reader=new Thread(()=>{
                string line;while((line=Console.ReadLine())!=null){
                    var command=line;
                    main.BeginInvoke((Action)(()=>{
                        if(command=="quit"){Application.ExitThread();return;}
                        if(command=="stall"){
                            SetFocus(input);Reply(new {focused=GetFocus()==input,at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()});
                            Thread.Sleep(14000);ShowWindow(h,4);Reply(new {visible=IsWindowVisible(h),at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()});
                        } else if(command=="main"||command=="alternate"){
                            var target=command=="main"?h:other;
                            SetActiveWindow(target);SetFocus(target);
                            Reply(new {activated=GetActiveWindow()==target&&GetFocus()==target,main.activations,main.deactivations,at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()});
                        } else if(command=="context"){
                            SetFocus(input);var context=ImmGetContext(input);if(context!=IntPtr.Zero)ImmReleaseContext(input,context);
                            Reply(new {focused=GetFocus()==input,inputContext=context!=IntPtr.Zero});
                        } else if(command=="other-owner"){
                            var ime=ImmGetDefaultIMEWnd(h);SetWindowLongPtr(ime,-8,other);Reply(new {owner=GetWindow(ime,4).ToInt64()});
                        } else throw new InvalidOperationException("Unknown test command");
                    }));
                }
            });reader.IsBackground=true;reader.Start();Application.Run();
        }
        return 0;
    }
}
