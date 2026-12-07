"""aihr-owned-build-sweep/v1: remove one OLD installation's owned build bytes after a resumed arrival.

The Node installer (owned-build-sweep.mjs) plans the sweep, retains the original audit records and writes one
immutable owned-sweep-intent-<planSha256>.json per selected installation. This script then re-proves, through directory
descriptors and without following links, that every selected child is exactly the planned directory and is
neither the running build (/opt/ai-hr/.next) nor the immediately previous retained build (the anchor
installation's `next`), validates every child before removing any, and records the verified absence.
It never touches the anchor installation, the active runtime or any audit record."""
from __future__ import annotations
import hashlib,json,os,platform,re,shutil,stat,sys
from pathlib import Path
POLICY="aihr-owned-build-sweep/v1"
INTENT_KIND="OWNED_BUILD_SWEEP_INTENT"
RESULT_KIND="OWNED_BUILD_SWEEP_BYTES_ABSENT_AUDIT_RETAINED"
UUID=r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}"
# Same original records the normal cleanup retains (staging-build-install.mjs retainNormalCleanupAudit).
AUDIT=[("system-testing.json","preparedSha256",80*1024),("successful-build.json","successfulObservationSha256",1024**2),
       ("build-provenance.json","provenanceSha256",1024**2),("bytes/build-bundle-files.json","manifestSha256",16*1024**2)]
INTENT_KEYS=["activeDirectory","anchorInstallId","authorizationSha256","children","directory","format","installId","kind","planSha256",
             "policy","previousBuildId","previousDirectory","runningBuildId","sourceDirectory"]
def require(value,message):
    if not value:raise ValueError("Owned build sweep refused: "+message)
def canonical(value):return (json.dumps(value,sort_keys=True,separators=(",",":"))+"\n").encode()
def identity(st):return {"device":st.st_dev,"inode":st.st_ino}
def private(path):
    st=path.lstat()
    require(path.is_absolute() and path.resolve()==path and stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o700,"owned canonical0700 directory required")
    return st
def read_record(fd,name,bound=64*1024):
    handle=os.open(name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=fd)
    try:
        before=os.fstat(handle)
        require(stat.S_ISREG(before.st_mode) and before.st_uid==os.getuid() and before.st_nlink==1 and 0<before.st_size<=bound,"bounded owned immutable record required: "+name)
        data=b""
        while len(data)<=bound:
            chunk=os.read(handle,min(1024*1024,bound+1-len(data)))
            if not chunk:break
            data+=chunk
        require(len(data)==before.st_size and identity(os.fstat(handle))==identity(before),"record changed during read: "+name)
        return data
    finally:os.close(handle)
def publish(fd,name,value):
    handle=os.open(name,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600,dir_fd=fd)
    try:
        data=canonical(value);offset=0
        while offset<len(data):offset+=os.write(handle,data[offset:])
        os.fsync(handle)
    finally:os.close(handle)
    os.fsync(fd)
def build_id(fd):
    handle=os.open("BUILD_ID",os.O_RDONLY|os.O_NOFOLLOW,dir_fd=fd)
    try:
        st=os.fstat(handle);require(stat.S_ISREG(st.st_mode) and 0<st.st_size<=513,"bounded build ID required")
        value=os.read(handle,514).decode().strip();require(re.fullmatch(r"[A-Za-z0-9_-]{1,512}",value),"valid build ID required");return value
    finally:os.close(handle)
def open_directory(name,fd):return os.open(name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
def audit_retained(fd,grant):
    """Every original audit record is already retained under audit/ with the digest the installation grant binds."""
    audit=open_directory("audit",fd)
    try:
        require(stat.S_IMODE(os.fstat(audit).st_mode)==0o700 and os.fstat(audit).st_uid==os.getuid(),"private retained audit directory required")
        for name,key,bound in AUDIT:
            folder,leaf=(name.split("/") if "/" in name else (None,name))
            handle=open_directory(folder,audit) if folder else audit
            try:require(hashlib.sha256(read_record(handle,leaf,bound)).hexdigest()==grant["build"][key],"retained original audit record differs: "+name)
            finally:
                if folder:os.close(handle)
    finally:os.close(audit)
def sweep_install(directory,source,plan_sha256):
    directory=Path(directory).absolute();source=Path(source).absolute()
    require(platform.system()=="Linux" and shutil.rmtree.avoids_symlink_attacks,"Linux descriptor-relative safe removal required")
    require(isinstance(plan_sha256,str) and re.fullmatch(r"[a-f0-9]{64}",plan_sha256),"exact plan digest required")
    intent_name,result_name="owned-sweep-intent-"+plan_sha256+".json","owned-sweep-result-"+plan_sha256+".json"
    initial=private(directory);private(directory.parent)
    require(directory.parent.name==".aihr-ci-builds" and re.fullmatch(UUID,directory.name),"exact private installation location required")
    require(source.resolve()==source and source.is_dir() and not source.is_relative_to(directory.parent),"canonical separate runtime source required")
    handles=[]
    try:
        parent=os.open(directory.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);handles.append(parent)
        fd=open_directory(directory.name,parent);handles.append(fd)
        source_fd=os.open(source,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);handles.append(source_fd)
        active_fd=open_directory(".next",source_fd);handles.append(active_fd)
        require(identity(os.fstat(fd))==identity(initial),"installation replaced before sweep")
        intent_bytes=read_record(fd,intent_name);intent=json.loads(intent_bytes)
        authorization=read_record(fd,"authorization.json",32768);grant=json.loads(authorization)
        require(sorted(intent)==INTENT_KEYS and intent["format"]==1 and intent["kind"]==INTENT_KIND and intent["policy"]==POLICY
                and intent["installId"]==directory.name and intent["directory"]==identity(initial) and intent["sourceDirectory"]==str(source)
                and intent["authorizationSha256"]==hashlib.sha256(authorization).hexdigest() and grant.get("installId")==directory.name
                and re.fullmatch(UUID,intent["anchorInstallId"]) and intent["anchorInstallId"]!=directory.name
                and intent["planSha256"]==plan_sha256,"exact immutable sweep intent required")
        running,previous=intent["runningBuildId"],intent["previousBuildId"]
        require(re.fullmatch(r"[A-Za-z0-9_-]{1,512}",running) and re.fullmatch(r"[A-Za-z0-9_-]{1,512}",previous) and running!=previous,"exact running/previous build identities required")
        protected_directories=[intent["activeDirectory"]]+([intent["previousDirectory"]] if intent["previousDirectory"] is not None else [])
        def active():
            """The running build, and the anchor's retained previous build when it still exists, are unchanged."""
            require(identity(os.stat(".next",dir_fd=source_fd,follow_symlinks=False))==intent["activeDirectory"]
                    and identity(os.fstat(active_fd))==intent["activeDirectory"] and build_id(active_fd)==running,"active runtime/build identity changed")
            require(identity(os.stat(directory.name,dir_fd=parent,follow_symlinks=False))==identity(initial),"installation path replaced")
            if intent["previousDirectory"] is not None:
                anchor=open_directory(intent["anchorInstallId"],parent)
                try:
                    kept=open_directory("next",anchor)
                    try:require(identity(os.fstat(kept))==intent["previousDirectory"] and build_id(kept)==previous,"immediately previous retained build changed")
                    finally:os.close(kept)
                finally:os.close(anchor)
        active()
        children=intent["children"]
        require(isinstance(children,list) and 0<len(children)<=2 and len({c.get("name") for c in children})==len(children),"exact planned children required")
        for child in children:
            require(sorted(child)==["buildId","directory","name","state"] and child["name"] in ("next","packet"),"exact planned child required")
            require(child["directory"] not in protected_directories and child["buildId"] not in (running,previous),"planned child is the running or previous build")
            if child["name"]=="packet":require(child["buildId"]==grant["build"]["nextBuildId"] and child["state"]=="packet","packet carries a different build")
        # Validate EVERY planned child before removing any. Absence is safe on a retry of this same intent and is
        # reported as verified absence, never attributed to a new deletion.
        for child in children:
            try:st=os.stat(child["name"],dir_fd=fd,follow_symlinks=False)
            except FileNotFoundError:continue
            require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and identity(st)==child["directory"],"planned child type/owner/identity changed: "+child["name"])
            if child["name"]=="next":
                handle=open_directory("next",fd)
                try:require(build_id(handle)==child["buildId"],"planned old build identity differs")
                finally:os.close(handle)
            else:audit_retained(fd,grant)
        for child in children:
            active()
            try:st=os.stat(child["name"],dir_fd=fd,follow_symlinks=False)
            except FileNotFoundError:continue
            require(stat.S_ISDIR(st.st_mode) and identity(st)==child["directory"],"planned child replaced: "+child["name"])
            shutil.rmtree(child["name"],dir_fd=fd);os.fsync(fd)
        active()
        names=[child["name"] for child in children]
        for name in names:
            try:os.stat(name,dir_fd=fd,follow_symlinks=False)
            except FileNotFoundError:continue
            raise ValueError("Owned build sweep refused: planned child remains: "+name)
        result={"format":1,"kind":RESULT_KIND,"policy":POLICY,"installId":directory.name,"planSha256":intent["planSha256"],
                "intentSha256":hashlib.sha256(intent_bytes).hexdigest(),"authorizationSha256":intent["authorizationSha256"],
                "runningBuildId":running,"previousBuildId":previous,"activeDirectory":intent["activeDirectory"],
                "verifiedAbsent":names,"auditEvidenceRetained":True,"releaseHandbackVerified":False}
        try:require(json.loads(read_record(fd,result_name))==result,"existing sweep result differs")
        except FileNotFoundError:publish(fd,result_name,result)
        return result
    finally:
        for handle in reversed(handles):os.close(handle)
if __name__=="__main__":
    # Only the CLI on commissioned staging is guarded; isolated fixture functions stay pure.
    import pathlib
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / 'scripts/staging'))
    sys.dont_write_bytecode = True
    from lease import guard_server_cli
    guard_server_cli()
    try:
        require(len(sys.argv)==3,"usage: sweep-install.py PRIVATE_INSTALL_DIRECTORY PLAN_SHA256")
        print(json.dumps(sweep_install(sys.argv[1],"/opt/ai-hr",sys.argv[2]),sort_keys=True))
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as error:
        print(str(error),file=sys.stderr);sys.exit(1)
