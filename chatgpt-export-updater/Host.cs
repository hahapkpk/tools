using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Threading;

class ExportUpdater {
    const string Root="https://raw.githubusercontent.com/hahapkpk/tools/main/chatgpt-export-updater/";
    static readonly string home=AppDomain.CurrentDomain.BaseDirectory;
    static readonly JavaScriptSerializer json=new JavaScriptSerializer();
    static readonly Encoding utf=new UTF8Encoding(false,true);
    static string live,id;
    static string Local(string path){return Path.Combine(home,path);}
    class Envelope {public string payload,signature,version;}
    class Release {public string version,product,notes,sha256; public Dictionary<string,string> files;}
    class Request {public string action,version;}
    class Config {public string path,id;}
    static void Require(bool ok,string message){if(!ok)throw new InvalidDataException(message);}
    static string VersionAt(string dir){
        var m=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(dir,"manifest.json")));
        string v=(string)m["version"];
        Require(Regex.IsMatch(v,@"^[0-9]+\.[0-9]+\.[0-9]+$"),"无效的本地版本");
        return v;
    }
    static string Hash(byte[] bytes){
        using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-","");
    }
    static Release Verify(string doc){
        var env=json.Deserialize<Envelope>(doc);
        var payload=Convert.FromBase64String(env.payload);
        using(var rsa=new RSACryptoServiceProvider(new CspParameters(24))){
            rsa.PersistKeyInCsp=false;
            rsa.FromXmlString(File.ReadAllText(Local("public.xml")));
            Require(rsa.VerifyData(payload,"SHA256",Convert.FromBase64String(env.signature)),"更新签名无效");
        }
        var r=json.Deserialize<Release>(utf.GetString(payload));
        Require(r.product=="hahapkpk/chatgpt-export" && env.version==r.version &&
            Regex.IsMatch(r.version,@"^[0-9]+\.[0-9]+\.[0-9]+$") && r.files.ContainsKey("manifest.json"),"版本信息不匹配");
        foreach(string name in r.files.Keys)Require(Regex.IsMatch(name,@"^[a-zA-Z0-9_-]+\.(js|css|html|json|md|txt)$"),"包内路径不合法");
        return r;
    }
    static void CheckTree(string dir,Release r){
        Require((File.GetAttributes(dir)&FileAttributes.ReparsePoint)==0 && Directory.GetFileSystemEntries(dir).Length==r.files.Count,"扩展目录有额外文件或链接，已停止");
        foreach(var pair in r.files){
            string f=Path.Combine(dir,pair.Key);
            Require(File.Exists(f)&&(File.GetAttributes(f)&FileAttributes.ReparsePoint)==0&&Hash(File.ReadAllBytes(f))==pair.Value,"文件不一致，未覆盖 "+pair.Key);
        }
        Require(VersionAt(dir)==r.version,"文件版本错误");
    }
    static Release Trusted(string dir){
        var r=Verify(File.ReadAllText(Local("trusted/"+VersionAt(dir)+".json")));
        CheckTree(dir,r);
        return r;
    }
    static byte[] Fetch(string url,int limit){
        var req=(HttpWebRequest)WebRequest.Create(url);
        req.UserAgent="ChatGPT-Export-Updater/2.1";req.Timeout=18000;req.ReadWriteTimeout=18000;
        req.Headers["Cache-Control"]="no-cache";
        using(var response=req.GetResponse())
        using(var input=response.GetResponseStream())
        using(var output=new MemoryStream()){
            byte[] buf=new byte[32768];int n;
            while((n=input.Read(buf,0,buf.Length))>0){
                Require(output.Length+n<=limit,"下载超过大小限制");output.Write(buf,0,n);
            }
            return output.ToArray();
        }
    }
    static string Latest(){
        string stamp=DateTime.UtcNow.Ticks.ToString();
        try{return utf.GetString(Fetch(Root+"version.json?t="+stamp,131072));}
        catch(WebException){var raw=utf.GetString(Fetch("https://api.github.com/repos/hahapkpk/tools/contents/chatgpt-export-updater/version.json?ref=main&t="+stamp,262144));return utf.GetString(Convert.FromBase64String((string)json.Deserialize<Dictionary<string,object>>(raw)["content"]));}
    }
    static string Backup(string current){
        foreach(var dir in Directory.GetDirectories(Local("backups")).OrderByDescending(x=>x)){
            try{var v=VersionAt(dir);if(new Version(v)<new Version(current)){Trusted(dir);return dir;}}catch{}
        }
        return null;
    }
    static void Install(string stage,Release next){
        var old=Trusted(live);
        CheckTree(stage,next);
        var backup=Local("backups/"+DateTime.UtcNow.ToString("yyyyMMddHHmmssfffffff")+"-"+old.version);
        Directory.Move(live,backup);
        try{
            Directory.Move(stage,live);
            CheckTree(live,next);
        }catch{
            if(Directory.Exists(live))Directory.Move(live,Local("failed-"+Guid.NewGuid().ToString("N")));
            Directory.Move(backup,live);
            CheckTree(live,old);
            throw;
        }
    }
    static object Execute(Request request){
        var current=VersionAt(live);
        if(request.action=="status"||request.action=="check"){
            var local=Trusted(live);
            var back=Backup(current);
            var remote=request.action=="check"?Verify(Latest()):local;
            return new {ok=true,current=current,latest=remote.version,notes=remote.notes,
                available=new Version(remote.version)>new Version(current),backup=back==null?"":VersionAt(back)};
        }
        Require(request.action=="update"||request.action=="rollback","不支持的操作");
        Trusted(live);
        var stage=Local("stage-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try {
            Release next;
            if(request.action=="rollback"){
                string back=Backup(current);
                Require(back!=null,"没有可用的旧版本备份");
                next=Trusted(back);
                Require(request.version==next.version,"备份有变化，请重新确认");
                foreach(var f in next.files.Keys)File.Copy(Path.Combine(back,f),Path.Combine(stage,f));
            } else {
                string doc=Latest();
                next=Verify(doc);
                Require(next.version==request.version,"远端版本已变化，请重新检查");
                Require(new Version(next.version)>new Version(current),"当前已是最新版本");
                string name="ChatGPT-Vector-PDF-"+next.version+".zip";
                byte[] bytes;
                try {bytes=Fetch(Root+"packages/"+name,16777216);}
                catch(WebException){bytes=Fetch("https://github.com/hahapkpk/tools/releases/download/chatgpt-export-v"+next.version+"/"+name,16777216);}
                Require(Hash(bytes)==next.sha256,"安装包哈希不匹配");
                using(var z=new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read)){
                    Require(z.Entries.Count==next.files.Count,"安装包文件数量不匹配");
                    long size=0;
                    foreach(var entry in z.Entries){
                        Require(next.files.ContainsKey(entry.FullName)&&(size+=entry.Length)<67108864,"安装包路径或大小不合法");
                        entry.ExtractToFile(Path.Combine(stage,entry.FullName));
                    }
                }
                CheckTree(stage,next);
                File.WriteAllText(Local("trusted/"+next.version+".json"),doc,utf);
            }
            Install(stage,next);
            return new {ok=true,current=next.version,previous=current,action=request.action};
        } finally {
            if(Directory.Exists(stage)){
                foreach(string f in Directory.GetFiles(stage)) File.Delete(f);
                Directory.Delete(stage);
            }
        }
    }
    static int Main(string[] args){
        bool native=args.Length>0&&args[0].StartsWith("chrome-extension://",StringComparison.Ordinal);
        object response;int rc=0;
        try {
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            var config=json.Deserialize<Config>(File.ReadAllText(Local("config.json")));
            live=config.path;id=config.id;
            Request request;
            if(native){
                Require(args[0]=="chrome-extension://"+id+"/","扩展未授权");
                using(var reader=new BinaryReader(Console.OpenStandardInput())){
                    int len=reader.ReadInt32();Require(len>0&&len<4096,"消息大小错误");
                    request=json.Deserialize<Request>(utf.GetString(reader.ReadBytes(len)));
                }
            }else{
                request=new Request{action=args.Length>0?args[0]:"status",version=args.Length>1?args[1]:null};
            }
            using(var mutex=new Mutex(false,"Local\\hahapkpk.ChatGPTExport."+id)){
                try{Require(mutex.WaitOne(2000),"另一个更新正在执行");}catch(AbandonedMutexException){}
                try{response=Execute(request);}finally{mutex.ReleaseMutex();}
            }
        }catch(Exception ex){rc=1;response=new {ok=false,error=ex.Message};}
        var result=json.Serialize(response);
        if(native){
            using(var writer=new BinaryWriter(Console.OpenStandardOutput())){
                var bytes=utf.GetBytes(result);writer.Write(bytes.Length);writer.Write(bytes);
            }
        }else{Console.OutputEncoding=utf;Console.WriteLine(result);}
        return rc;
    }
}
