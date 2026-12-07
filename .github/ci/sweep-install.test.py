"""aihr-owned-build-sweep/v1 removal fixtures: actual private directories; no application, service, network or database.
The platform probe is pinned to Linux so the same descriptor-relative removal also runs on a developer Mac."""
import hashlib,importlib.util,json,os,shutil,sys,tempfile,unittest
from pathlib import Path
from unittest import mock
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location("sweep_install",Path(__file__).with_name("sweep-install.py"));sweep=importlib.util.module_from_spec(spec);spec.loader.exec_module(sweep)
PLAN="ab"*32
OLD="00000000-0000-4000-8000-000000000002";ANCHOR="00000000-0000-4000-8000-000000000004"
class SweepTests(unittest.TestCase):
    def setUp(self):
        self.linux=mock.patch.object(sweep.platform,"system",return_value="Linux");self.linux.start()
        self.temp=tempfile.TemporaryDirectory(prefix="owned-sweep-");self.root=Path(self.temp.name).resolve()
        self.parent=self.root/".aihr-ci-builds";self.parent.mkdir(mode=0o700)
        self.source=self.root/"source";self.source.mkdir();(self.source/".next").mkdir();(self.source/".next/BUILD_ID").write_text("B4\n")
        self.anchor=self.parent/ANCHOR;self.anchor.mkdir(mode=0o700);(self.anchor/"next").mkdir();(self.anchor/"next/BUILD_ID").write_text("B3\n")
        self.directory=self.parent/OLD;self.directory.mkdir(mode=0o700)
        (self.directory/"next").mkdir();(self.directory/"next/BUILD_ID").write_text("B1\n");(self.directory/"next/server.js").write_text("old compiled bytes")
        (self.directory/"packet/bytes").mkdir(parents=True);(self.directory/"packet").chmod(0o700);(self.directory/"packet/bytes/build-bundle.tar.gz").write_text("old archive")
        (self.directory/"audit/bytes").mkdir(parents=True);(self.directory/"audit").chmod(0o700)
        build={"nextBuildId":"B2"}
        for name,key,_ in sweep.AUDIT:
            data=("original "+name+"\n").encode();(self.directory/"audit"/name).write_bytes(data);build[key]=hashlib.sha256(data).hexdigest()
        self.grant={"installId":OLD,"baselineBuildId":"B1","build":build}
        authorization=sweep.canonical(self.grant);(self.directory/"authorization.json").write_bytes(authorization)
        st=lambda p:sweep.identity(p.stat())
        self.intent={"format":1,"kind":sweep.INTENT_KIND,"policy":sweep.POLICY,"planSha256":PLAN,"installId":OLD,"directory":st(self.directory),
            "authorizationSha256":hashlib.sha256(authorization).hexdigest(),"sourceDirectory":str(self.source),"anchorInstallId":ANCHOR,
            "activeDirectory":st(self.source/".next"),"runningBuildId":"B4","previousDirectory":st(self.anchor/"next"),"previousBuildId":"B3",
            "children":[{"name":"next","directory":st(self.directory/"next"),"buildId":"B1","state":"retained-after-activation"},
                        {"name":"packet","directory":st(self.directory/"packet"),"buildId":"B2","state":"packet"}]}
        self.save_intent()
    def save_intent(self):
        path=self.directory/("owned-sweep-intent-"+PLAN+".json")
        if path.exists():path.unlink()
        path.write_bytes(sweep.canonical(self.intent))
    def tearDown(self):self.linux.stop();self.temp.cleanup()
    def run_sweep(self,plan=PLAN):return sweep.sweep_install(self.directory,self.source,plan)
    def assert_untouched(self):
        self.assertEqual((self.directory/"next/BUILD_ID").read_text(),"B1\n");self.assertTrue((self.directory/"packet/bytes/build-bundle.tar.gz").exists())
        self.assert_protected()
    def assert_protected(self):
        self.assertEqual((self.source/".next/BUILD_ID").read_text(),"B4\n");self.assertEqual((self.anchor/"next/BUILD_ID").read_text(),"B3\n")
        for name,_,_ in sweep.AUDIT:self.assertEqual((self.directory/"audit"/name).read_text(),"original "+name+"\n")
    def test_removes_only_planned_children_and_records_verified_absence(self):
        outside=self.root/"outside";outside.mkdir();(outside/"sentinel").write_text("preserve")
        (self.directory/"next/native-alias").symlink_to(outside,target_is_directory=True)
        result=self.run_sweep()
        self.assertEqual(result["verifiedAbsent"],["next","packet"]);self.assertTrue(result["auditEvidenceRetained"]);self.assertFalse(result["releaseHandbackVerified"])
        self.assertFalse((self.directory/"next").exists());self.assertFalse((self.directory/"packet").exists())
        self.assertEqual((outside/"sentinel").read_text(),"preserve");self.assert_protected()
        self.assertEqual(json.loads((self.directory/("owned-sweep-result-"+PLAN+".json")).read_text()),result)
        self.assertEqual(result["intentSha256"],hashlib.sha256((self.directory/("owned-sweep-intent-"+PLAN+".json")).read_bytes()).hexdigest())
    def test_replay_of_the_same_intent_rechecks_absence_without_new_claims(self):
        first=self.run_sweep();self.assertEqual(self.run_sweep(),first)
    def test_interrupted_removal_resumes_only_the_same_intent(self):
        real=shutil.rmtree
        def interrupted(name,dir_fd):
            real(name,dir_fd=dir_fd)
            if name=="next":raise OSError("interrupted after the first child")
        with mock.patch.object(sweep.shutil,"rmtree",side_effect=interrupted):
            with self.assertRaises(OSError):self.run_sweep()
        self.assertFalse((self.directory/"next").exists());self.assertTrue((self.directory/"packet").exists())
        self.assertEqual(self.run_sweep()["verifiedAbsent"],["next","packet"]);self.assertFalse((self.directory/"packet").exists())
    def test_refuses_when_the_running_build_changed(self):
        (self.source/".next/BUILD_ID").write_text("B5\n")
        with self.assertRaisesRegex(ValueError,"active runtime/build identity changed"):self.run_sweep()
        (self.source/".next/BUILD_ID").write_text("B4\n");self.assert_untouched()
    def test_refuses_when_the_previous_retained_build_changed_or_vanished(self):
        (self.anchor/"next/BUILD_ID").write_text("B2\n")
        with self.assertRaisesRegex(ValueError,"immediately previous retained build changed"):self.run_sweep()
        (self.anchor/"next/BUILD_ID").write_text("B3\n");shutil.rmtree(self.anchor/"next")
        with self.assertRaises(FileNotFoundError):self.run_sweep()
        self.assertTrue((self.directory/"next").exists() and (self.directory/"packet").exists())
    def test_validates_every_child_before_removing_any(self):
        # Create the replacement first: Linux reuses a just-freed inode, so delete-then-recreate could keep the identity.
        (self.directory/"packet.new").mkdir(mode=0o700);shutil.rmtree(self.directory/"packet");(self.directory/"packet.new").rename(self.directory/"packet")
        with self.assertRaisesRegex(ValueError,"planned child type/owner/identity changed: packet"):self.run_sweep()
        self.assertEqual((self.directory/"next/BUILD_ID").read_text(),"B1\n")
    def test_refuses_a_relabelled_old_build(self):
        (self.directory/"next/BUILD_ID").write_text("B0\n")
        with self.assertRaisesRegex(ValueError,"planned old build identity differs"):self.run_sweep()
        self.assertTrue((self.directory/"packet").exists())
    def test_refuses_an_intent_that_names_a_protected_build_or_directory(self):
        for patch in [{"buildId":"B4"},{"buildId":"B3"},{"directory":self.intent["activeDirectory"]},{"directory":self.intent["previousDirectory"]}]:
            original=self.intent["children"][0];self.intent["children"][0]={**original,**patch};self.save_intent()
            with self.assertRaisesRegex(ValueError,"running or previous build"):self.run_sweep()
            self.intent["children"][0]=original
        self.save_intent();self.assert_untouched()
    def test_refuses_an_intent_for_the_anchor_or_another_plan(self):
        self.intent["anchorInstallId"]=OLD;self.save_intent()
        with self.assertRaisesRegex(ValueError,"exact immutable sweep intent required"):self.run_sweep()
        with self.assertRaises(FileNotFoundError):self.run_sweep("cd"*32)
        with self.assertRaisesRegex(ValueError,"exact plan digest required"):self.run_sweep("not-a-digest")
        self.assert_untouched()
    def test_refuses_a_packet_without_its_retained_audit_records(self):
        (self.directory/"audit/bytes/build-bundle-files.json").write_text("forged")
        with self.assertRaisesRegex(ValueError,"retained original audit record differs"):self.run_sweep()
        (self.directory/"audit/bytes/build-bundle-files.json").unlink()
        with self.assertRaises(FileNotFoundError):self.run_sweep()
        self.assertTrue((self.directory/"next").exists() and (self.directory/"packet").exists())
    def test_refuses_a_packet_that_carries_another_build(self):
        self.intent["children"][1]["buildId"]="B9";self.save_intent()
        with self.assertRaisesRegex(ValueError,"packet carries a different build"):self.run_sweep()
    def test_refuses_off_linux_and_outside_the_private_builds_location(self):
        with mock.patch.object(sweep.platform,"system",return_value="Darwin"):
            with self.assertRaisesRegex(ValueError,"Linux descriptor-relative"):self.run_sweep()
        self.directory.chmod(0o755)
        with self.assertRaisesRegex(ValueError,"owned canonical0700"):self.run_sweep()
        self.directory.chmod(0o700);self.assert_untouched()
if __name__=="__main__":unittest.main()
