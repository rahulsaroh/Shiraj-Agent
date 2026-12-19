// Win32 host compiled in a dedicated, short-lived PowerShell process.
// Only the fixed script is executable. Per-run values arrive as JSON on stdin.
export const windowsHost = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class Ac {
  [DllImport("userenv.dll", CharSet = CharSet.Unicode, ExactSpelling=true)]
  public static extern int CreateAppContainerProfile(string name, string displayName, string description, IntPtr capabilities, uint capabilityCount, out IntPtr sid);
  [DllImport("userenv.dll", CharSet = CharSet.Unicode, ExactSpelling=true)]
  public static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
  [DllImport("userenv.dll", CharSet = CharSet.Unicode, ExactSpelling=true)]
  public static extern int DeleteAppContainerProfile(string name);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool ConvertStringSidToSid(string stringSid, out IntPtr sid);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr LocalFree(IntPtr h);

  [StructLayout(LayoutKind.Sequential)]
  public struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }
  [StructLayout(LayoutKind.Sequential)]
  public struct SECURITY_CAPABILITIES { public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX; public int dwY; public int dwXSize; public int dwYSize; public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute;
    public int dwFlags; public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2;
    public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr prev, IntPtr ret);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool DeleteProcThreadAttributeList(IntPtr list);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CreateProcess(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFOEX si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr h);

  public static string SidToString(IntPtr sid) {
    IntPtr s; ConvertSidToStringSid(sid, out s); string r = Marshal.PtrToStringUni(s); LocalFree(s); return r;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct Attributes { public int size; public IntPtr descriptor; public int inherit; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CreateNamedPipe(string name,uint mode,uint flags,uint max,uint write,uint read,uint timeout,ref Attributes sa);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool SetInformationJobObject(IntPtr job,int type,byte[] info,int size);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool TerminateJobObject(IntPtr job,uint code);
  static void Check(bool ok) { if(!ok) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); }
  [DllImport("advapi32.dll",SetLastError=true)]
  static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)]
  static extern bool GetTokenInformation(IntPtr token,int kind,IntPtr buffer,int size,out int actual);
  [DllImport("advapi32.dll")]
  static extern bool EqualSid(IntPtr expected,IntPtr actual);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern uint ResumeThread(IntPtr thread);

  // Inspect the actual suspended process. Reject a desktop token or a profile mismatch.
  static void VerifyContainer(IntPtr child,IntPtr expected){
    IntPtr token;
    Check(OpenProcessToken(child,8,out token));
    var info=Marshal.AllocHGlobal(512);
    try {
      int size;
      Check(GetTokenInformation(token,29,info,512,out size));
      if(Marshal.ReadInt32(info)!=1) throw new InvalidOperationException("Unconfined backend token");
      Check(GetTokenInformation(token,31,info,512,out size));
      IntPtr actual=Marshal.ReadIntPtr(info);
      if(actual==IntPtr.Zero||!EqualSid(expected,actual))throw new InvalidOperationException("Unexpected AppContainer SID");
    } finally { Marshal.FreeHGlobal(info); CloseHandle(token); }
  }
  static IntPtr job;
  static IntPtr process;
  // Remove junctions without traversing their targets. AionCore materializes
  // per-conversation skill junctions even when a turn uses no tools.
  public static void DetachLinks(string root) {
    var dir=new System.IO.DirectoryInfo(root);
    if((dir.Attributes & System.IO.FileAttributes.ReparsePoint)!=0) {
      dir.Delete(false);
      return;
    }
    foreach(var child in dir.GetDirectories()) DetachLinks(child.FullName);
  }
  public static void Stop() {
    if(job!=IntPtr.Zero) {
      TerminateJobObject(job,1);
      CloseHandle(job);
      job=IntPtr.Zero;
    }
    if(process!=IntPtr.Zero) { WaitForSingleObject(process,5000); CloseHandle(process); }
  }
  public static int Launch(IntPtr sid,string runtime,string data,string pipe,string modelPipe,string team) {
    if(IntPtr.Size!=8) throw new PlatformNotSupportedException();
    // Job membership is atomic with process creation. Closing the host also kills descendants.
    job=CreateJobObject(IntPtr.Zero,null);
    Check(job!=IntPtr.Zero);
    byte[] limits=new byte[144];
    BitConverter.GetBytes(0x2000).CopyTo(limits,16);
    Check(SetInformationJobObject(job,9,limits,limits.Length));
    var sa=new Attributes {size=Marshal.SizeOf(typeof(Attributes)),inherit=1};
    var handles=new IntPtr[3];
    for(int i=0;i<handles.Length;i++) {
      handles[i]=CreateNamedPipe(pipe+i,0x40080003,8,1,65536,65536,0,ref sa);
      Check(handles[i]!=new IntPtr(-1));
    }
    IntPtr size=IntPtr.Zero;
    InitializeProcThreadAttributeList(IntPtr.Zero,3,0,ref size);
    var list=Marshal.AllocHGlobal(size);
    Check(InitializeProcThreadAttributeList(list,3,0,ref size));
    var caps=new SECURITY_CAPABILITIES {AppContainerSid=sid};
    var sc=Marshal.AllocHGlobal(Marshal.SizeOf(caps));
    Marshal.StructureToPtr(caps,sc,false);
    var inherited=Marshal.AllocHGlobal(24);
    Marshal.Copy(handles,0,inherited,3);
    var jp=Marshal.AllocHGlobal(8);
    Marshal.WriteIntPtr(jp,job);
    Check(UpdateProcThreadAttribute(list,0,(IntPtr)0x20009,sc,(IntPtr)Marshal.SizeOf(caps),IntPtr.Zero,IntPtr.Zero));
    Check(UpdateProcThreadAttribute(list,0,(IntPtr)0x20002,inherited,(IntPtr)24,IntPtr.Zero,IntPtr.Zero));
    Check(UpdateProcThreadAttribute(list,0,(IntPtr)0x2000D,jp,(IntPtr)8,IntPtr.Zero,IntPtr.Zero));
    var si=new STARTUPINFOEX { lpAttributeList=list };
    si.StartupInfo.cb=Marshal.SizeOf(typeof(STARTUPINFOEX));
    var win=Environment.GetFolderPath(Environment.SpecialFolder.Windows);
    var env=Marshal.StringToHGlobalUni(String.Join("\0",new[]{
      "AIONUI_BUNDLED_MANAGED_RESOURCES="+runtime+@"\managed-resources",
      "AIONUI_GATEWAY_HANDLES="+handles[1]+","+handles[2],
      "AIONUI_MODEL_PIPE="+modelPipe,"AIONUI_TEAM_ROOT="+team,"APPDATA="+data,"COMSPEC="+win+@"\System32\cmd.exe",
      "HOME="+data,"LOCALAPPDATA="+data,"PATH="+win+@"\System32","SystemRoot="+win,
      "TEMP="+data,"TMP="+data,"USERPROFILE="+data,"windir="+win,""}));
    string exe=runtime+@"\aioncore.exe";
    string cmd="\""+exe+"\" --gateway-handle "+handles[0]+" --data-dir \""+data+"\" --local --managed-resources-mode bundled";
    PROCESS_INFORMATION pi;
    Check(CreateProcess(exe,cmd,IntPtr.Zero,IntPtr.Zero,true,0x08080404,env,data,ref si,out pi));
    process=pi.hProcess;
    try {
      VerifyContainer(process,sid);
      Check(ResumeThread(pi.hThread)==1);
    } finally {CloseHandle(pi.hThread);}
    foreach(var h in handles) CloseHandle(h);
    DeleteProcThreadAttributeList(list);
    foreach(var h in new[]{list,sc,inherited,jp,env}) Marshal.FreeHGlobal(h);
    return pi.dwProcessId;
  }
}
'@
$config=$env:AION_CONFIG | ConvertFrom-Json
$parent=[Diagnostics.Process]::GetProcessById([int]$config.parentPid)
$null=$parent.Handle
$ptr=[IntPtr]::Zero
$name='AionRun'+$config.id
$acl=Join-Path $env:SystemRoot 'System32\icacls.exe'
function Grant-RunAccess($dir,$access){
  & $acl $dir /grant "*$($sid):(OI)(CI)$access" /L | Out-Null
  if($LASTEXITCODE){throw 'Run folder access failed'}
}
if([Ac]::CreateAppContainerProfile($name,$name,$name,[IntPtr]::Zero,0,[ref]$ptr) -ne 0){throw 'AppContainer creation failed'}
try {
  $sid=[Ac]::SidToString($ptr)
  Grant-RunAccess $config.runtime RX
  Grant-RunAccess $config.data M
  Grant-RunAccess $config.team M
  $child=[Ac]::Launch($ptr,$config.runtime,$config.data,$config.pipe,$config.modelPipe,$config.team)
  [IO.File]::WriteAllText((Join-Path $env:TEMP ready),"$sid $child")
  while(-not $parent.WaitForExit(200)){
    if([IO.File]::Exists((Join-Path $env:TEMP stop))){break}
  }
  $orphaned=$parent.HasExited
} finally {
  [Ac]::Stop()
  try {
    if($sid){
      $folder=[IO.DirectoryInfo]::new($config.team)
      if($folder.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Team root changed'}
      $security=$folder.GetAccessControl()
      $security.PurgeAccessRules([Security.Principal.SecurityIdentifier]::new($sid))
      $folder.SetAccessControl($security)
    }
    [Ac]::DetachLinks($config.data)
  } finally {
    if([Ac]::DeleteAppContainerProfile($name) -ne 0){throw 'Profile cleanup failed'}
  }
  if($orphaned) {
    $root=[IO.DirectoryInfo]::new($env:TEMP)
    if($root.Name -notmatch '^aion-team-[a-z0-9]{6}$' -or
       $root.FullName -ne $config.staging -or
       $config.data -ne (Join-Path $root.FullName data) -or
       $config.runtime -ne (Join-Path $root.FullName runtime)){throw 'Invalid cleanup path'}
    for($i=0;$i -lt 20;$i++){
      $root.Refresh()
      if($root.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Invalid staging root'}
      try {
        [Ac]::DetachLinks($root.FullName)
        $root.Delete($true)
        break
      } catch [IO.IOException] {
        if($i -eq 19){throw}
        Start-Sleep -Milliseconds 150
      }
    }
  }
}
`;
