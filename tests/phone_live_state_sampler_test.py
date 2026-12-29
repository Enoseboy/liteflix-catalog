"""No device needed. Run with: python tests/phone_live_state_sampler_test.py"""
import importlib.util,pathlib,unittest
file=pathlib.Path(__file__).resolve().parents[1]/"tools/qa/phone_live_state_sampler.py"
spec=importlib.util.spec_from_file_location("lf_live_sampler",file);sampler=importlib.util.module_from_spec(spec);spec.loader.exec_module(sampler)
WIFI="Active default network: 7\nNetworkAgentInfo network{5} Transports: WIFI Capabilities: NOT_METERED\nNetworkAgentInfo network{7} Transports: WIFI Capabilities: INTERNET&NOT_METERED"
FRONT="topResumedActivity=ActivityRecord{abc u0 "+sampler.PACKAGE+"/.MainActivity}"
def xml(station="Demo",stage="正在播",package=sampler.PACKAGE):
 return '<?xml version="1.0"?><hierarchy><node package="'+package+'" text="'+station+' '+stage+'"/></hierarchy>'
class SamplerTests(unittest.TestCase):
 def test_default_network_only(self):
  self.assertTrue(sampler.wifi_unmetered(WIFI))
  for s in [WIFI.replace("Transports: WIFI Capabilities: INTERNET","Transports: CELLULAR Capabilities: INTERNET"),WIFI.replace("INTERNET&NOT_METERED","INTERNET"),"",WIFI.replace("network{7}","network{17}")]:
   self.assertFalse(sampler.wifi_unmetered(s))
 def test_labels_need_both_exact_station_and_own_package(self):
  self.assertEqual(sampler.state_from_tree(xml(),"Demo"),"正在播")
  for txt in [xml(station="Demo2"),xml(package="other"),xml(stage="正在连接直播…"),"empty","<?xml malformed></hierarchy>"]:
   self.assertEqual(sampler.state_from_tree(txt,"Demo"),"未观察到")
 def test_stops_before_ui_if_foreground_or_network_not_safe(self):
  calls=[]
  def rd(*c):calls.append(c);return FRONT if c[-1]=="activities" else "other"
  rows,msg=sampler.collect(rd,"Demo",5,5)
  self.assertEqual(rows,[]);self.assertTrue(calls);self.assertFalse(any("uiautomator" in c for c in calls));self.assertIn("已停止",msg)
 def test_output_observations_are_not_video_frames(self):
  tick=[0]
  def rd(*c):return FRONT if c[-1]=="activities" else WIFI if c[-1]=="connectivity" else xml()
  rows,msg=sampler.collect(rd,"Demo",10,5,clock=lambda:tick[0],sleep=lambda n:tick.__setitem__(0,tick[0]+n))
  self.assertEqual(msg,"完成采样");self.assertEqual([r["seconds"] for r in rows],[0,5,10]);self.assertEqual(set(rows[0]),{"seconds","state"})
 def test_capture_is_discarded_if_application_switches(self):
  front=[FRONT,"other"]
  def rd(*c):return front.pop(0) if c[-1]=="activities" else WIFI if c[-1]=="connectivity" else xml()
  rows,msg=sampler.collect(rd,"Demo",5,5)
  self.assertEqual(rows,[]);self.assertIn("丢弃",msg)
if __name__=="__main__":unittest.main()
