using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// Only reparents explicitly supplied, PID-verified windows. No process search,
// injection, network endpoint, or client termination capability.
internal static class WindowHost {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr Window; public uint Message; public UIntPtr WParam; public IntPtr LParam; public uint Time; public Point Point; public uint Private; }
    [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateWindowEx(uint exStyle,string className,string text,uint style,int x,int y,int width,int height,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr param);
    [DllImport("user32.dll",SetLastError=true)] static extern bool DestroyWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool EnableWindow(IntPtr window,bool enable);
    [DllImport("user32.dll",EntryPoint="PeekMessageW")] static extern bool PeekMessage(out Msg msg,IntPtr hwnd,uint first,uint last,uint remove);
    [DllImport("user32.dll",EntryPoint="GetMessageW",SetLastError=true)] static extern int GetMessage(out Msg msg,IntPtr hwnd,uint first,uint last);
    [DllImport("user32.dll",EntryPoint="DispatchMessageW")] static extern IntPtr DispatchMessage(ref Msg msg);
    [DllImport("user32.dll",EntryPoint="SendMessageW")] static extern IntPtr SendMessage(IntPtr window,uint message,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref Msg msg);
    [DllImport("user32.dll",EntryPoint="PostThreadMessageW",SetLastError=true)] static extern bool PostThreadMessage(uint thread,uint message,UIntPtr w,IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct GuiThread { public uint Size,Flags; public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret; public Rect CaretRect; }
    [DllImport("user32.dll",SetLastError=true)] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint command);
    [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr h);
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
    const int Style=-16,ExStyle=-20,Owner=-8;
    const uint GetOwner=4;
    const long Child=0x40000000L,Popup=0x80000000L,Visible=0x10000000L,Frame=0x00CF0000L,AppWindow=0x40000L,ToolWindow=0x80L;
    const uint NoActivate=0x10,NoOwnerZOrder=0x200,FrameChanged=0x20;
    const uint Disabled=0x08000000,ClipChildren=0x02000000,ClipSiblings=0x04000000,AsyncWindowPos=0x4000;
    // Windows implicitly joins the input queues of a cross-thread parent and
    // child. Each account therefore owns a window thread and a hidden top-level
    // parking parent. Reparenting its gate breaks the connection to Flyme and
    // the next account even if this client's own window thread has stopped.
    sealed class AccountDispatcher : Control {
        const int Command=0x8002;
        readonly IntPtr window;
        readonly object commandLock=new object();
        Action pending;
        internal AccountDispatcher() { window=Handle; }
        internal void Run(Action action) {
            // Control.Invoke posts a message. Windows can withhold posted
            // messages from this STA while the joined Signal input queue is
            // stalled. Sent control messages are serviced independently.
            lock(commandLock) {
                var completed=new TaskCompletionSource<bool>();
                pending=()=>{try{action();completed.SetResult(true);}catch(Exception e){completed.SetException(e);}};
                try {
                    SendMessage(window,Command,IntPtr.Zero,IntPtr.Zero);
                    if(!completed.Task.IsCompleted)throw new InvalidOperationException("Account window dispatcher did not handle its command");
                    completed.Task.GetAwaiter().GetResult();
                } finally { Interlocked.Exchange(ref pending,null); }
            }
        }
        protected override void WndProc(ref Message message) {
            if(message.Msg==Command) {
                var action=Interlocked.Exchange(ref pending,null);
                if(action!=null)action();
                return;
            }
            base.WndProc(ref message);
        }
    }
    sealed class AccountWindows {
        readonly AccountDispatcher dispatch;
        internal IntPtr Gate,Park;
        internal AccountWindows() {
            var ready=new TaskCompletionSource<AccountDispatcher>();
            var thread=new Thread(()=>{
                try {
                    using(var control=new AccountDispatcher()) {
                        ready.SetResult(control);
                        Application.Run();
                    }
                } catch(Exception error) { if(!ready.TrySetException(error))throw; }
            });
            thread.IsBackground=true;thread.SetApartmentState(ApartmentState.STA);thread.Start();
            dispatch=ready.Task.GetAwaiter().GetResult();
            try { OnThread(()=>{
                Park=CreateWindowEx(0x80,"STATIC",null,unchecked((uint)Popup)|Disabled,0,0,1,1,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
                Check(Park!=IntPtr.Zero,"Create hidden account parking window");
                Gate=CreateWindowEx(0x4,"STATIC",null,(uint)Child|Disabled|ClipChildren|ClipSiblings,0,0,1,1,Park,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
                Check(Gate!=IntPtr.Zero,"Create account container");
            }); } catch { Close();throw; }
        }
        internal void OnThread(Action action) { dispatch.Run(action); }
        internal void Close() { OnThread(()=>{
            if(IsWindow(Gate))Check(DestroyWindow(Gate),"Destroy account container");
            if(IsWindow(Park))Check(DestroyWindow(Park),"Destroy account parking window");
            Application.ExitThread();
        }); }
    }
    sealed class Entry {
        public IntPtr Handle,Parent; public uint Pid; public long Style,ExStyle,AttachRequest; public Rect Rect; public volatile bool Attached; public bool Discarded;
        public AccountWindows Windows; public IntPtr Gate {get{return Windows==null?IntPtr.Zero:Windows.Gate;}}
        public int X,Y,Width=1,Height=1;
    }
    sealed class WindowState {
        public string parent { get; set; }
        public bool visible { get; set; }
        public string container { get; set; }
        public bool containerVisible { get; set; }
        public bool isolated { get; set; }
        public bool parked { get; set; }
        public object bounds { get; set; }
    }
    sealed class UncertainWindowException : Exception {
        public UncertainWindowException(string message,Exception cause) : base(message,cause) {}
    }
    static readonly ConcurrentDictionary<string,Entry> entries=new ConcurrentDictionary<string,Entry>();
    static readonly List<Task> focusTransfers=new List<Task>();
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
    static void MoveInputWindowOwner(Entry item,IntPtr from,IntPtr to) {
        // Windows can leave the client's default IME popup owned by Flyme
        // after its gate is parked. Reactivating Flyme would synchronously
        // reorder that popup and wait for the stalled client's GUI thread.
        var thread=Verify(item.Handle,item.Pid);
        var ime=ImmGetDefaultIMEWnd(item.Handle);
        if(ime==IntPtr.Zero||OwnerThread(ime,item.Pid)!=thread||GetWindow(ime,GetOwner)!=from)return;
        SetLastError(0);
        var old=SetWindowLongPtr(ime,Owner,to);
        var error=Marshal.GetLastWin32Error();
        // Input methods may replace their window. Never write a cached HWND.
        if(ImmGetDefaultIMEWnd(item.Handle)!=ime||OwnerThread(ime,item.Pid)!=thread)return;
        if(old==IntPtr.Zero&&error!=0)throw new Win32Exception(error,"Move client input window owner");
        if(GetWindow(ime,GetOwner)==from)throw new InvalidOperationException("Client input window still has its previous owner");
    }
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
            if(item.Attached&&BelongsTo(item,focus)&&OwnerThread(item.Handle,item.Pid)!=0&&GetParent(item.Handle)==item.Gate&&GetParent(item.Gate)==parent) {
                return HostIsForeground()?pair.Key:null;
            }
        }
        return null;
    }
    static void Hide(Entry item,uint parentThread) {
        // The client can later run a stale showInactive(), but it cannot show
        // or enable this independently owned parent.
        item.Windows.OnThread(()=>{ShowWindow(item.Gate,0);EnableWindow(item.Gate,false);});
        if(GetParent(item.Gate)!=item.Windows.Park)item.Windows.OnThread(()=>Reparent(item.Gate,item.Windows.Park));
        MoveInputWindowOwner(item,parent,item.Windows.Park);
        // Detach its input queue before handing back any residual focus.
        // SetFocus can wait for WM_KILLFOCUS on an unresponsive client.
        if(BelongsTo(item,ReadKeyboardFocus(parentThread)))ReleaseFocus(item,parentThread);
    }
    static void ReleaseFocus(Entry item,uint parentThread) {
        TransferFocus(parentThread,()=>{
            var target=HostIsForeground()?parent:IntPtr.Zero;
            return BelongsTo(item,GetFocus())?(IntPtr?)target:null;
        },()=>!BelongsTo(item,ReadKeyboardFocus(parentThread)));
    }
    static void TransferFocus(uint targetThread,Func<IntPtr?> chooseTarget,Func<bool> committed) {
        // SetFocus commits the keyboard target before synchronous notification
        // to either GUI thread. A stalled client can hold WM_KILLFOCUS or
        // WM_SETFOCUS. Only the Windows focus transition matters to the next
        // command; the worker never sets focus a second time when it resumes.
        int started=0;
        var transfer=Task.Factory.StartNew(()=>{
            var thread=GetCurrentThreadId();
            Check(AttachThreadInput(thread,targetThread,true),"Attach keyboard focus thread");
            try {
                var target=chooseTarget();
                if(target.HasValue) {
                    Volatile.Write(ref started,1);
                    SetFocus(target.Value);
                }
            } finally { Check(AttachThreadInput(thread,targetThread,false),"Detach keyboard focus thread"); }
        },CancellationToken.None,TaskCreationOptions.LongRunning,TaskScheduler.Default);
        focusTransfers.Add(transfer);
        if(!SpinWait.SpinUntil(()=>transfer.IsCompleted||Volatile.Read(ref started)!=0&&committed(),1000))
            throw new UncertainWindowException("Windows did not commit the keyboard focus change",null);
        CheckCompletedFocusTransfers();
    }
    static void CheckCompletedFocusTransfers() {
        for(int i=focusTransfers.Count-1;i>=0;i--) {
            var transfer=focusTransfers[i];if(!transfer.IsCompleted)continue;
            focusTransfers.RemoveAt(i);
            try { transfer.GetAwaiter().GetResult(); }
            catch(Exception error) { throw new UncertainWindowException("Keyboard focus handoff failed: "+error.Message,error); }
        }
    }
    static WindowState State(Entry entry) {
        Verify(entry.Handle,entry.Pid);
        bool parked=entry.Windows!=null&&GetParent(entry.Gate)==entry.Windows.Park&&IsWindow(entry.Windows.Park)&&!IsWindowVisible(entry.Windows.Park);
        bool gated=entry.Gate!=IntPtr.Zero&&GetParent(entry.Handle)==entry.Gate&&(parked||GetParent(entry.Gate)==parent);
        var frame=gated?entry.Gate:entry.Handle;
        Rect rect;Check(GetWindowRect(frame,out rect),"GetWindowRect");
        var owner=GetParent(frame);var point=new Point {X=rect.Left,Y=rect.Top};
        if(owner!=IntPtr.Zero)Check(ScreenToClient(owner,ref point),"ScreenToClient");
        double scale=GetDpiForWindow(owner==IntPtr.Zero?entry.Handle:owner)/96.0;if(scale<=0)throw new InvalidOperationException("Window DPI unavailable");
        bool gateShown=gated&&(ReadStyle(entry.Gate,Style)&Visible)!=0;
        return new WindowState {parent=HandleString(gated?parent:owner),visible=IsWindowVisible(entry.Handle),container=gated?HandleString(entry.Gate):null,containerVisible=gateShown,parked=gated&&parked,
            isolated=gated&&parked&&!gateShown&&!IsWindowEnabled(entry.Gate)&&!BelongsTo(entry,ReadKeyboardFocus(Verify(parent,parentPid))),
            bounds=new {x=point.X/scale,y=point.Y/scale,width=(rect.Right-rect.Left)/scale,height=(rect.Bottom-rect.Top)/scale}};
    }
    static void DestroyGate(Entry entry) {
        if(entry.Windows!=null){entry.Windows.Close();entry.Windows=null;}
    }
    static void Forget(string id,Entry entry) {
        ((ICollection<KeyValuePair<string,Entry>>)entries).Remove(new KeyValuePair<string,Entry>(id,entry));
    }
    static object Restore(string id,Entry entry,bool restoreVisibility) {
        if(OwnerThread(entry.Handle,entry.Pid)==0){DestroyGate(entry);Forget(id,entry);return new {destroyed=true};}
        ShowWindow(entry.Handle,0);
        if(GetParent(entry.Handle)!=entry.Parent)Reparent(entry.Handle,entry.Parent);
        ChangeStyle(entry.Handle,Style,entry.Style&~Visible);ChangeStyle(entry.Handle,ExStyle,entry.ExStyle);
        if(entry.Windows!=null) {
            MoveInputWindowOwner(entry,entry.Windows.Park,entry.Handle);
            MoveInputWindowOwner(entry,parent,entry.Handle);
        }
        Check(SetWindowPos(entry.Handle,IntPtr.Zero,entry.Rect.Left,entry.Rect.Top,entry.Rect.Right-entry.Rect.Left,entry.Rect.Bottom-entry.Rect.Top,NoActivate|NoOwnerZOrder|FrameChanged),"Restore window bounds");
        bool expectedVisible=restoreVisibility&&(entry.Style&Visible)!=0;
        if(expectedVisible)ShowWindow(entry.Handle,4);
        var state=State(entry);
        if(state.parent!=HandleString(entry.Parent)||state.visible!=expectedVisible)throw new InvalidOperationException("Restored window state was not confirmed");
        DestroyGate(entry);Forget(id,entry);
        return state;
    }
    static void Release() {
        Exception failure=null;
        foreach(var pair in entries) {
            try { Restore(pair.Key,pair.Value,false); } catch(Exception error) { if(failure==null)failure=error; }
        }
        if(failure!=null)throw new UncertainWindowException("Managed window could not be detached: "+failure.Message,failure);
    }
    static double Number(Dictionary<string,object> args,string key) { var value=Convert.ToDouble(args[key],CultureInfo.InvariantCulture);if(Double.IsNaN(value)||Double.IsInfinity(value))throw new ArgumentException("Invalid window bounds");return value; }
    static object Execute(Dictionary<string,object> args) {
        var action=(string)args["action"];
        if(action=="close"){Release();return new {closed=true};}
        CheckCompletedFocusTransfers();
        if(action=="focus-state"){
            var focused=FocusedAccount(Verify(parent,parentPid));
            if(args.ContainsKey("requireIsolatedAttach"))return new {id=focused,parallelAttach=true};
            return new {id=focused};
        }
        var id=(string)args["id"];if(!System.Text.RegularExpressions.Regex.IsMatch(id,@"^[\w-]{1,100}$"))throw new ArgumentException("Invalid account id");
        if(action=="discard-exited") {
            var pid=Convert.ToUInt32(args["pid"]);Entry old;
            if(entries.TryGetValue(id,out old)&&old.Pid==pid&&old.AttachRequest==Convert.ToInt64(args["attachRequestId"])) {
                lock(old) {
                    if(OwnerThread(old.Handle,pid)!=0)throw new InvalidOperationException("Cannot discard a live client window");
                    old.Discarded=true;Forget(id,old);
                    // An unfinished attach still owns its local windows and
                    // cleans them when its native call returns.
                    if(old.Attached)DestroyGate(old);
                }
            }
            return new {discarded=true};
        }
        if(action=="detach") {
            if(!entries.ContainsKey(id))throw new InvalidOperationException("Account window not attached");
            if(!entries[id].Attached)throw new InvalidOperationException("Account window attach is pending");
            try { return Restore(id,entries[id],false); }
            catch(Exception error) { throw new UncertainWindowException("Window detach could not be confirmed: "+error.Message,error); }
        }
        var parentThread=Verify(parent,parentPid);
        if(action=="attach") {
            if(entries.ContainsKey(id))throw new InvalidOperationException("Window already attached");
            var h=Handle(args["handle"]);var pid=Convert.ToUInt32(args["pid"]);Verify(h,pid);
            if(pid==parentPid||h==parent)throw new InvalidOperationException("Child PID must be distinct from host");
            foreach(var existing in entries.Values)if(existing.Handle==h)throw new InvalidOperationException("Window already belongs to another account");
            var entry=new Entry {Handle=h,Pid=pid,AttachRequest=Convert.ToInt64(args["requestId"]),Parent=GetParent(h),Style=ReadStyle(h,Style),ExStyle=ReadStyle(h,ExStyle)};
            if(entry.Parent!=IntPtr.Zero)throw new InvalidOperationException("Expected an independent client main window");
            Check(GetWindowRect(h,out entry.Rect),"GetWindowRect");
            if(!entries.TryAdd(id,entry))throw new InvalidOperationException("Window already attached");
            // SetParent, style updates and ShowWindow can send synchronous
            // messages to the client's GUI thread. This first attachment starts
            // parked and cannot present an account; other requests can continue.
            return Task.Factory.StartNew<object>(()=>{
                try {
                    Verify(h,pid);ShowWindow(h,0);
                    entry.Windows=new AccountWindows();
                    Verify(h,pid);ChangeStyle(h,Style,(entry.Style|Child)&~(Popup|Frame|Visible));ChangeStyle(h,ExStyle,(entry.ExStyle|ToolWindow)&~AppWindow);Reparent(h,entry.Gate);
                    Verify(h,pid);ShowWindow(h,4);
                    var state=State(entry);
                    if(!state.isolated||state.visible)throw new InvalidOperationException("Attached window isolation was not confirmed");
                    lock(entry) {
                        if(entry.Discarded)throw new InvalidOperationException("Client exited during account attachment");
                        entry.Attached=true;
                    }
                    return state;
                }
                catch(Exception error) {
                    try { Restore(id,entry,true); }
                    catch(Exception cleanup) { throw new UncertainWindowException(error.Message+"; restore failed: "+cleanup.Message,error); }
                    throw;
                }
            },CancellationToken.None,TaskCreationOptions.LongRunning,TaskScheduler.Default);
        }
        if(!entries.ContainsKey(id))throw new InvalidOperationException("Account window not attached");
        var item=entries[id];
        if(!item.Attached)throw new UncertainWindowException("Window attachment is awaiting recovery",null);
        var childThread=Verify(item.Handle,item.Pid);
        var gateParent=GetParent(item.Gate);
        if(GetParent(item.Handle)!=item.Gate||(gateParent!=parent&&gateParent!=item.Windows.Park))throw new UncertainWindowException("Managed window lost its account container",null);
        if(action=="bounds") {
            double x=Number(args,"x"),y=Number(args,"y"),width=Number(args,"width"),height=Number(args,"height");
            if(x<0||y<0||width<=0||height<=0)throw new ArgumentException("Invalid window bounds");
            double scale=GetDpiForWindow(parent)/96.0;Rect client;Check(GetClientRect(parent,out client),"GetClientRect");
            int px=(int)Math.Min(Math.Max(0,client.Right-1),Math.Round(x*scale)),py=(int)Math.Min(Math.Max(0,client.Bottom-1),Math.Round(y*scale));
            int pw=(int)Math.Max(1,Math.Min(client.Right-px,Math.Round(width*scale))),ph=(int)Math.Max(1,Math.Min(client.Bottom-py,Math.Round(height*scale)));
            item.X=px;item.Y=py;item.Width=pw;item.Height=ph;
            item.Windows.OnThread(()=>Check(SetWindowPos(item.Gate,IntPtr.Zero,px,py,pw,ph,NoActivate|NoOwnerZOrder),"Resize account container"));
            // SetParent joins the window threads' input queues. ASYNCWINDOWPOS
            // queues the child resize only when called from a separate queue.
            Task.Run(()=>{Verify(item.Handle,item.Pid);Check(SetWindowPos(item.Handle,IntPtr.Zero,0,0,pw,ph,NoActivate|NoOwnerZOrder|AsyncWindowPos),"Queue embedded window resize");}).GetAwaiter().GetResult();
        } else if(action=="visible") {
            if((bool)args["visible"])item.Windows.OnThread(()=>{
                if(GetParent(item.Gate)!=parent){
                    Reparent(item.Gate,parent);
                    MoveInputWindowOwner(item,item.Windows.Park,parent);
                    Check(SetWindowPos(item.Gate,IntPtr.Zero,item.X,item.Y,item.Width,item.Height,NoActivate|NoOwnerZOrder),"Position active account container");
                }
                EnableWindow(item.Gate,true);ShowWindow(item.Gate,4);
            });
            else {
                Hide(item,parentThread);
                var hidden=State(item);
                if(!hidden.isolated||hidden.visible)throw new UncertainWindowException("Account window isolation could not be confirmed",null);
                return hidden;
            }
        }
        else if(action=="focus") {
            if(!IsWindowVisible(item.Handle))throw new InvalidOperationException("Cannot focus a hidden client");
            if(!HostIsForeground())return new {focused=false,reason="host-not-foreground"};
            bool pointerOnly=args.ContainsKey("pointerOnly")&&(bool)args["pointerOnly"];
            string skipped=null;
            TransferFocus(childThread,()=>{
                if(!HostIsForeground()){skipped="host-not-foreground";return null;}
                if(BelongsTo(item,GetFocus()))return null;
                if(pointerOnly&&!PointerTargets(item)){skipped="pointer-not-in-client";return null;}
                return item.Handle;
            },()=>BelongsTo(item,ReadKeyboardFocus(parentThread)));
            if(skipped!=null)return new {focused=false,reason=skipped};
            if(!BelongsTo(item,ReadKeyboardFocus(parentThread)))throw new InvalidOperationException("Client focus was not acquired");
            return new {focused=true};
        } else throw new ArgumentException("Unknown window command");
        return State(item);
    }
    static void Reply(object packet) { lock(json)Console.WriteLine(json.Serialize(packet)); }
    static void ReplyError(object requestId,Exception error) {
        Reply(new {requestId=requestId,ok=false,error=error.Message,uncertain=error is UncertainWindowException});
    }
    static int Main(string[] args) {
        try {
            if(args.Length!=2)throw new ArgumentException("Host HWND and PID required");parent=Handle(args[0]);parentPid=UInt32.Parse(args[1],CultureInfo.InvariantCulture);Verify(parent,parentPid);
            var thread=GetCurrentThreadId();
            const uint command=0x8001;
            Msg msg;PeekMessage(out msg,IntPtr.Zero,0,0,0);
            var lines=new ConcurrentQueue<string>();
            var reader=new Thread(()=>{
                string input;
                do {
                    input=Console.ReadLine();lines.Enqueue(input);
                    if(!PostThreadMessage(thread,command,UIntPtr.Zero,IntPtr.Zero))return;
                } while(input!=null);
            });
            reader.IsBackground=true;reader.Start();
            var attaching=new List<Task>();
            for(;;) {
                int fetched=GetMessage(out msg,IntPtr.Zero,0,0);
                if(fetched<0)throw new Win32Exception(Marshal.GetLastWin32Error(),"GetMessage");
                if(fetched==0)break;
                if(msg.Window!=IntPtr.Zero||msg.Message!=command){TranslateMessage(ref msg);DispatchMessage(ref msg);continue;}
                string line;
                if(!lines.TryDequeue(out line))throw new InvalidOperationException("Missing window command");
                if(line==null)break;
                object requestId=null;
                try {
                    if(line.Length>4096)throw new ArgumentException("Window command too large");
                    Dictionary<string,object> input;lock(json)input=json.Deserialize<Dictionary<string,object>>(line);requestId=input["requestId"];
                    attaching.RemoveAll(task=>task.IsCompleted);
                    if((string)input["action"]=="close")Task.WaitAll(attaching.ToArray());
                    var result=Execute(input);var attach=result as Task<object>;
                    if(attach!=null){
                        var replyId=requestId;
                        attaching.Add(attach.ContinueWith(task=>{
                            try {Reply(new {requestId=replyId,ok=true,result=task.GetAwaiter().GetResult()});}
                            catch(Exception error){ReplyError(replyId,error);}
                        },TaskScheduler.Default));
                        continue;
                    }
                    Reply(new {requestId=requestId,ok=true,result=result});
                    if((string)input["action"]=="close")return 0;
                } catch(Exception error) { ReplyError(requestId,error); }
            }
            Task.WaitAll(attaching.ToArray());
            Release();return 0;
        } catch(Exception error) { Console.Error.WriteLine(error.Message);return 1; }
    }
}
