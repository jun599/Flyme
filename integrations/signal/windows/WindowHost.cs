using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

// Only reparents explicitly supplied, PID-verified windows. No process search,
// injection, network endpoint, or client termination capability.
internal static class WindowHost {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [StructLayout(LayoutKind.Sequential)] struct GuiThread { public uint Size,Flags; public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret; public Rect CaretRect; }
    [DllImport("user32.dll",SetLastError=true)] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetDesktopWindow();
    [DllImport("user32.dll",SetLastError=true)] static extern IntPtr SetParent(IntPtr child,IntPtr parent);
    [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW",SetLastError=true)] static extern IntPtr GetWindowLongPtr(IntPtr h,int index);
    [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW",SetLastError=true)] static extern IntPtr SetWindowLongPtr(IntPtr h,int index,IntPtr value);
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int command);
    [DllImport("user32.dll",SetLastError=true)] static extern bool GetWindowRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll",SetLastError=true)] static extern bool GetClientRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll",SetLastError=true)] static extern bool ScreenToClient(IntPtr h,ref Point point);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetFocus();
    [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr h);
    [DllImport("user32.dll",SetLastError=true)] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll",SetLastError=true)] static extern bool GetGUIThreadInfo(uint thread,ref GuiThread info);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr child);
    [DllImport("user32.dll",SetLastError=true)] static extern bool AttachThreadInput(uint from,uint to,bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern void SetLastError(uint code);
    const int Style=-16,ExStyle=-20;
    const long Child=0x40000000L,Popup=0x80000000L,Visible=0x10000000L,Frame=0x00CF0000L,AppWindow=0x40000L,ToolWindow=0x80L;
    const uint NoActivate=0x10,NoOwnerZOrder=0x200,FrameChanged=0x20;
    sealed class Entry { public IntPtr Handle,Parent; public uint Pid; public long Style,ExStyle; public Rect Rect; public bool Attached; }
    sealed class WindowState {
        public string parent { get; set; }
        public bool visible { get; set; }
        public object bounds { get; set; }
    }
    sealed class UncertainWindowException : Exception {
        public UncertainWindowException(string message,Exception cause) : base(message,cause) {}
    }
    static readonly Dictionary<string,Entry> entries=new Dictionary<string,Entry>();
    static readonly JavaScriptSerializer json=new JavaScriptSerializer { MaxJsonLength=16384 };
    static IntPtr parent; static uint parentPid;
    static IntPtr Handle(object value) { return new IntPtr(unchecked((long)UInt64.Parse(Convert.ToString(value,CultureInfo.InvariantCulture),CultureInfo.InvariantCulture))); }
    static void Check(bool ok,string operation) { if(!ok)throw new Win32Exception(Marshal.GetLastWin32Error(),operation); }
    static uint OwnerThread(IntPtr h,uint expected) { uint pid;var thread=GetWindowThreadProcessId(h,out pid);return pid==expected&&IsWindow(h)?thread:0; }
    static uint Verify(IntPtr h,uint expected) { var thread=OwnerThread(h,expected);if(thread==0)throw new InvalidOperationException("Window PID mismatch or window has closed");return thread; }
    static long ReadStyle(IntPtr h,int index) { SetLastError(0);var result=GetWindowLongPtr(h,index);if(result==IntPtr.Zero&&Marshal.GetLastWin32Error()!=0)throw new Win32Exception(Marshal.GetLastWin32Error(),"GetWindowLongPtr");return result.ToInt64(); }
    static void ChangeStyle(IntPtr h,int index,long value) { SetLastError(0);var result=SetWindowLongPtr(h,index,new IntPtr(value));if(result==IntPtr.Zero&&Marshal.GetLastWin32Error()!=0)throw new Win32Exception(Marshal.GetLastWin32Error(),"SetWindowLongPtr"); }
    static void Reparent(IntPtr h,IntPtr target) { SetLastError(0);var result=SetParent(h,target);if(result==IntPtr.Zero&&Marshal.GetLastWin32Error()!=0)throw new Win32Exception(Marshal.GetLastWin32Error(),"SetParent");var actual=GetParent(h);if(actual!=target&&!(target==IntPtr.Zero&&actual==GetDesktopWindow()))throw new InvalidOperationException("Window parent was not changed"); }
    static string HandleString(IntPtr h) { return unchecked((ulong)h.ToInt64()).ToString(CultureInfo.InvariantCulture); }
    static bool HostIsForeground() { var foreground=GetForegroundWindow();return foreground==parent||IsChild(parent,foreground); }
    static bool BelongsTo(Entry item,IntPtr focus) { return focus==item.Handle||IsChild(item.Handle,focus); }
    static bool PointerTargets(Entry item) {
        Point point;Check(GetCursorPos(out point),"Read pointer position");
        return BelongsTo(item,WindowFromPoint(point));
    }
    static IntPtr ReadKeyboardFocus(uint thread) {
        var info=new GuiThread {Size=(uint)Marshal.SizeOf(typeof(GuiThread))};
        Check(GetGUIThreadInfo(thread,ref info),"Read host keyboard focus");
        return info.Focus;
    }
    static string FocusedAccount(uint parentThread) {
        if(!HostIsForeground())return null;
        var focus=ReadKeyboardFocus(parentThread);
        if(focus==IntPtr.Zero||!IsWindowVisible(focus))return null;
        foreach(var pair in entries) {
            var item=pair.Value;
            if(item.Attached&&BelongsTo(item,focus)&&OwnerThread(item.Handle,item.Pid)!=0&&GetParent(item.Handle)==parent) {
                return HostIsForeground()?pair.Key:null;
            }
        }
        return null;
    }
    static void Hide(Entry item,uint parentThread) {
        bool returnFocus=HostIsForeground()&&BelongsTo(item,ReadKeyboardFocus(parentThread));
        ShowWindow(item.Handle,0);
        if(!returnFocus||!HostIsForeground())return;
        // SetParent joins input queues. SW_HIDE alone can leave focus on the
        // hidden client, even while Chromium reports that the host is focused.
        var thread=GetCurrentThreadId();Check(AttachThreadInput(thread,parentThread,true),"Attach host focus thread");
        try {
            var focus=GetFocus();
            if(!HostIsForeground()||(focus!=IntPtr.Zero&&!BelongsTo(item,focus)))return;
            SetFocus(parent);
            uint focusedPid;GetWindowThreadProcessId(GetFocus(),out focusedPid);
            if(focusedPid!=parentPid)throw new InvalidOperationException("Host keyboard focus was not restored");
        } finally { Check(AttachThreadInput(thread,parentThread,false),"Detach host focus thread"); }
    }
    static WindowState State(Entry entry) {
        Verify(entry.Handle,entry.Pid);Rect rect;Check(GetWindowRect(entry.Handle,out rect),"GetWindowRect");
        var owner=GetParent(entry.Handle);var point=new Point {X=rect.Left,Y=rect.Top};
        if(owner!=IntPtr.Zero)Check(ScreenToClient(owner,ref point),"ScreenToClient");
        double scale=GetDpiForWindow(owner==IntPtr.Zero?entry.Handle:owner)/96.0;if(scale<=0)throw new InvalidOperationException("Window DPI unavailable");
        return new WindowState {parent=HandleString(owner),visible=IsWindowVisible(entry.Handle),bounds=new {x=point.X/scale,y=point.Y/scale,width=(rect.Right-rect.Left)/scale,height=(rect.Bottom-rect.Top)/scale}};
    }
    static object Restore(string id,bool restoreVisibility) {
        var entry=entries[id];
        if(OwnerThread(entry.Handle,entry.Pid)==0){entries.Remove(id);return new {destroyed=true};}
        ShowWindow(entry.Handle,0);
        if(GetParent(entry.Handle)!=entry.Parent)Reparent(entry.Handle,entry.Parent);
        ChangeStyle(entry.Handle,Style,entry.Style&~Visible);ChangeStyle(entry.Handle,ExStyle,entry.ExStyle);
        Check(SetWindowPos(entry.Handle,IntPtr.Zero,entry.Rect.Left,entry.Rect.Top,entry.Rect.Right-entry.Rect.Left,entry.Rect.Bottom-entry.Rect.Top,NoActivate|NoOwnerZOrder|FrameChanged),"Restore window bounds");
        bool expectedVisible=restoreVisibility&&(entry.Style&Visible)!=0;
        if(expectedVisible)ShowWindow(entry.Handle,4);
        var state=State(entry);
        if(state.parent!=HandleString(entry.Parent)||state.visible!=expectedVisible)throw new InvalidOperationException("Restored window state was not confirmed");
        entries.Remove(id);
        return state;
    }
    static void Release() {
        Exception failure=null;
        foreach(var id in new List<string>(entries.Keys)) {
            try { Restore(id,false); } catch(Exception error) { if(failure==null)failure=error; }
        }
        if(failure!=null)throw new UncertainWindowException("Managed window could not be detached: "+failure.Message,failure);
    }
    static double Number(Dictionary<string,object> args,string key) { var value=Convert.ToDouble(args[key],CultureInfo.InvariantCulture);if(Double.IsNaN(value)||Double.IsInfinity(value))throw new ArgumentException("Invalid window bounds");return value; }
    static object Execute(Dictionary<string,object> args) {
        var action=(string)args["action"];
        if(action=="close"){Release();return new {closed=true};}
        if(action=="focus-state")return new {id=FocusedAccount(Verify(parent,parentPid))};
        var id=(string)args["id"];if(!System.Text.RegularExpressions.Regex.IsMatch(id,@"^[\w-]{1,100}$"))throw new ArgumentException("Invalid account id");
        if(action=="detach") {
            if(!entries.ContainsKey(id))throw new InvalidOperationException("Account window not attached");
            try { return Restore(id,false); }
            catch(Exception error) { throw new UncertainWindowException("Window detach could not be confirmed: "+error.Message,error); }
        }
        var parentThread=Verify(parent,parentPid);
        if(action=="attach") {
            if(entries.ContainsKey(id))throw new InvalidOperationException("Window already attached");
            var h=Handle(args["handle"]);var pid=Convert.ToUInt32(args["pid"]);Verify(h,pid);
            if(pid==parentPid||h==parent)throw new InvalidOperationException("Child PID must be distinct from host");
            foreach(var existing in entries.Values)if(existing.Handle==h)throw new InvalidOperationException("Window already belongs to another account");
            var entry=new Entry {Handle=h,Pid=pid,Parent=GetParent(h),Style=ReadStyle(h,Style),ExStyle=ReadStyle(h,ExStyle)};
            if(entry.Parent!=IntPtr.Zero)throw new InvalidOperationException("Expected an independent client main window");
            Check(GetWindowRect(h,out entry.Rect),"GetWindowRect");
            entries.Add(id,entry);
            try {
                ShowWindow(h,0);
                ChangeStyle(h,Style,(entry.Style|Child)&~(Popup|Frame|Visible));ChangeStyle(h,ExStyle,(entry.ExStyle|ToolWindow)&~AppWindow);Reparent(h,parent);
                var state=State(entry);
                if(state.parent!=HandleString(parent)||state.visible)throw new InvalidOperationException("Attached window state was not confirmed");
                entry.Attached=true;
                return state;
            }
            catch(Exception error) {
                try { Restore(id,true); }
                catch(Exception cleanup) { throw new UncertainWindowException(error.Message+"; restore failed: "+cleanup.Message,error); }
                throw;
            }
        }
        if(!entries.ContainsKey(id))throw new InvalidOperationException("Account window not attached");
        var item=entries[id];
        if(!item.Attached)throw new UncertainWindowException("Window attachment is awaiting recovery",null);
        var childThread=Verify(item.Handle,item.Pid);
        if(GetParent(item.Handle)!=parent)throw new InvalidOperationException("Managed window lost its host parent");
        if(action=="bounds") {
            double x=Number(args,"x"),y=Number(args,"y"),width=Number(args,"width"),height=Number(args,"height");
            if(x<0||y<0||width<=0||height<=0)throw new ArgumentException("Invalid window bounds");
            double scale=GetDpiForWindow(parent)/96.0;Rect client;Check(GetClientRect(parent,out client),"GetClientRect");
            int px=(int)Math.Min(Math.Max(0,client.Right-1),Math.Round(x*scale)),py=(int)Math.Min(Math.Max(0,client.Bottom-1),Math.Round(y*scale));
            int pw=(int)Math.Max(1,Math.Min(client.Right-px,Math.Round(width*scale))),ph=(int)Math.Max(1,Math.Min(client.Bottom-py,Math.Round(height*scale)));
            Check(SetWindowPos(item.Handle,IntPtr.Zero,px,py,pw,ph,NoActivate|NoOwnerZOrder|FrameChanged),"Resize embedded window");
        } else if(action=="visible") { if((bool)args["visible"])ShowWindow(item.Handle,4);else Hide(item,parentThread); }
        else if(action=="focus") {
            if(!IsWindowVisible(item.Handle))throw new InvalidOperationException("Cannot focus a hidden client");
            if(!HostIsForeground())return new {focused=false,reason="host-not-foreground"};
            bool pointerOnly=args.ContainsKey("pointerOnly")&&(bool)args["pointerOnly"];
            var thread=GetCurrentThreadId();Check(AttachThreadInput(thread,childThread,true),"Attach focus thread");
            try {
                if(!HostIsForeground())return new {focused=false,reason="host-not-foreground"};
                var focused=GetFocus();
                if(!BelongsTo(item,focused)) {
                    if(pointerOnly&&!PointerTargets(item))return new {focused=false,reason="pointer-not-in-client"};
                    SetFocus(item.Handle);
                    if(!BelongsTo(item,GetFocus()))throw new InvalidOperationException("Client focus was not acquired");
                }
            }
            finally { Check(AttachThreadInput(thread,childThread,false),"Detach focus thread"); }
            return new {focused=true};
        } else throw new ArgumentException("Unknown window command");
        return State(item);
    }
    static int Main(string[] args) {
        try {
            if(args.Length!=2)throw new ArgumentException("Host HWND and PID required");parent=Handle(args[0]);parentPid=UInt32.Parse(args[1],CultureInfo.InvariantCulture);Verify(parent,parentPid);
            string line;
            while((line=Console.ReadLine())!=null) {
                object requestId=null;
                try {
                    if(line.Length>4096)throw new ArgumentException("Window command too large");
                    var input=json.Deserialize<Dictionary<string,object>>(line);requestId=input["requestId"];
                    var result=Execute(input);Console.WriteLine(json.Serialize(new {requestId=requestId,ok=true,result=result}));
                    if((string)input["action"]=="close")return 0;
                } catch(Exception error) { Console.WriteLine(json.Serialize(new {requestId=requestId,ok=false,error=error.Message,uncertain=error is UncertainWindowException})); }
            }
            Release();return 0;
        } catch(Exception error) { Console.Error.WriteLine(error.Message);return 1; }
    }
}
