import sys, pathlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/"scripts"))
import authorized_pipeline as p
URL="https://licensed.example/live.m3u8"
ORIGIN={"access-control-allow-origin":p.ORIGIN}
import unittest, tempfile, subprocess, shutil

class UHD(unittest.TestCase):
    def test_ladder(self):
        seen=[]
        def get(u,*args):
            if u==URL:
                return u,ORIGIN,('#EXTM3U\n'+''.join(f'#EXT-X-STREAM-INF:RESOLUTION={w}x{h}\n{h}.m3u8\n' for w,h in [(320,180),(640,360),(854,480),(1280,720),(1920,1080),(3840,2160)])).encode()
            if u.endswith('.m3u8'):
                seen.append(u.split('/')[-1])
                if '720.' in u: raise OSError()
                return u,ORIGIN,b'#EXTM3U\na.ts\nb.ts'
            return u,ORIGIN,b'ts'
        r=p.inspect_hls(URL,{},get,lambda b:dict(width=1920,height=1080,codec_name='h264'))
        self.assertEqual(seen,['2160.m3u8','1080.m3u8','720.m3u8','180.m3u8'])
        self.assertEqual(r['state'],'pending')
        self.assertEqual([s['height'] for s in r['decoded']],[1080]*3)

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'),'requires ffmpeg')
    def test_4k(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=blue:size=3840x2160:rate=4','-t','2','-c:v','libx264','-preset','ultrafast','-threads','2','-g','4','-f','hls','-hls_time','1',d+'/live.m3u8'],check=True,timeout=30)
            def get(u,*a):
                return u,ORIGIN,(pathlib.Path(d)/u.split('/')[-1]).read_bytes()
            r=p.inspect_hls(URL,{},get)
            self.assertEqual(r['state'],'passed')
            self.assertEqual((r['decoded'][0]['width'],r['decoded'][0]['height']),(3840,2160))
