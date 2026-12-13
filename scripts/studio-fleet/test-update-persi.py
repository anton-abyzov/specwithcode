#!/usr/bin/env python3
"""The `persi` launcher under test-update.py's ApplyRecovery harness: an update creates it beside
`specwithcode` with the same wrapper bytes, replaces only a launcher of ours, leaves another
program's persi alone and undoes its own write on rollback. Pure temporary metadata."""
import importlib.util,json,os,pathlib,unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('apply_update_base',pathlib.Path(__file__).with_name('test-update.py'))
updater_base=importlib.util.module_from_spec(spec);spec.loader.exec_module(updater_base)
update=updater_base.update
import launcher
from installation_descriptor import cli_persi_path
class PersiLauncherTests(updater_base.ApplyRecovery):
 def persi(self):return self.home/'.local/bin/persi'
 def test_persi_path_follows_the_identity_suffix(self):
  self.assertEqual(cli_persi_path(self.home,'m4'),self.home/'.local/bin/persi')
 def test_an_update_creates_persi_with_the_wrapper_bytes(self):
  self.assertFalse(self.persi().exists())
  self.execute();result=json.loads(self.output.read_text())
  self.assertEqual(result['phase'],'verified');self.assertEqual(result['cliPersi'],'created')
  self.assertEqual(self.persi().read_bytes(),self.wrapper.read_bytes());self.assertEqual(self.persi().stat().st_mode&0o777,0o700)
  self.assertFalse((pathlib.Path(result['backup'])/'cli-persi.sh').exists())
 def test_an_owned_persi_is_replaced_and_backed_up_on_its_own(self):
  self.persi().write_bytes(self.original[self.wrapper]);self.persi().chmod(0o700)
  self.execute();result=json.loads(self.output.read_text())
  self.assertEqual(result['cliPersi'],'replaced');self.assertEqual(result['cliAlias'],'created')
  self.assertEqual(self.persi().read_bytes(),self.wrapper.read_bytes())
  self.assertEqual((pathlib.Path(result['backup'])/'cli-persi.sh').read_bytes(),self.original[self.wrapper])
  self.assertFalse((pathlib.Path(result['backup'])/'cli-alias.sh').exists())
 def test_another_programs_persi_is_left_alone_and_never_fails_the_update(self):
  for kind in ['file','link']:
   with self.subTest(kind=kind):
    if self.persi().exists() or self.persi().is_symlink():self.persi().unlink()
    target=self.home/'other-persi'
    if kind=='file':self.persi().write_text('#!/bin/sh\necho another persi\n')
    else:target.write_text('another persi');self.persi().symlink_to(target)
    before=os.readlink(self.persi()) if kind=='link' else self.persi().read_bytes()
    self.output=self.home/('persi-'+kind+'.json');self.restart_calls=[];self.restarted=False
    (self.own/'userdata/server-runtime.json').write_text(json.dumps({'pid':100,'host':'127.0.0.1','port':8319}))
    self.execute();result=json.loads(self.output.read_text())
    self.assertEqual(result['phase'],'verified');self.assertEqual(result['cliPersi'],'foreign-left-untouched')
    self.assertEqual(os.readlink(self.persi()) if kind=='link' else self.persi().read_bytes(),before)
    if kind=='link':self.assertEqual(target.read_text(),'another persi')
 def test_a_persi_write_failure_is_reported_and_the_alias_still_written(self):
  with patch.object(launcher,'swap_cli_alias',side_effect=OSError(13,'Permission denied')):self.execute()
  result=json.loads(self.output.read_text())
  self.assertEqual(result['phase'],'verified');self.assertEqual(result['cliPersi'],'write-failed-left-as-is')
  self.assertEqual(result['cliAlias'],'created');self.assertFalse(self.persi().exists())
 def test_rollback_removes_a_created_persi(self):
  self.scenario='pre-restart-active'
  with self.assertRaises(AssertionError):self.execute()
  result=json.loads(self.output.read_text())
  self.assertEqual(result['rollback'],'restored-exact-owned-runtime-pointers');self.assertEqual(result['cliPersi'],'removed-on-rollback')
  self.assertFalse(self.persi().exists() or self.persi().is_symlink())
 def test_rollback_restores_an_owned_persi(self):
  self.persi().write_bytes(self.original[self.wrapper])
  self.scenario='restart-failed'
  with self.assertRaises(AssertionError):self.execute()
  result=json.loads(self.output.read_text())
  self.assertEqual(result['cliPersi'],'restored-on-rollback');self.assertEqual(self.persi().read_bytes(),self.original[self.wrapper])
 def test_an_early_failure_never_touches_persi(self):
  self.persi().write_bytes(self.original[self.wrapper])
  with patch.object(update,'atomic',side_effect=OSError(28,'No space left on device')),self.assertRaises(OSError):self.execute()
  result=json.loads(self.output.read_text())
  self.assertEqual(result['cliPersi'],'not-written-yet');self.assertEqual(self.persi().read_bytes(),self.original[self.wrapper])
if __name__=='__main__':unittest.main()
