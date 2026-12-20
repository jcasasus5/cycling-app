"""Resample seconds 900–990 from Fred Van Gestel's Valdrôme Part 2 GPX.
https://cycling.vangestel.online/indoor/videos/france/valdrome-2/ CC BY-NC-SA 4.0
ffmpeg -ss 900 -i FR_Valdrome_Part_2.mp4 -t 90 -an -vf fps=25 -c:v libx264 -crf 24 -maxrate 2200k -bufsize 4400k -g 25 -movflags +faststart static/lab/assets/valdrome.mp4
"""
import datetime
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import numpy as np
from pyproj import Geod
from scipy.ndimage import gaussian_filter1d

track = ET.parse('/tmp/v.gpx').findall('.//{*}trkpt')
t = np.array([datetime.datetime.fromisoformat(p.findtext('{*}time')).timestamp() for p in track])
t -= t[0]
lon,lat,h = np.array([(float(p.get('lon')), float(p.get('lat')), float(p.findtext('{*}ele'))) for p in track]).T
d = np.r_[0,Geod(ellps='WGS84').inv(lon[:-1],lat[:-1],lon[1:],lat[1:])[2].cumsum()]
s = np.arange(np.interp(900,t,d),np.interp(990,t,d),5)
z = np.interp(s,d,gaussian_filter1d(h,4))
points = np.column_stack((np.interp(s,d,lon).round(6),np.interp(s,d,lat).round(6),z.round(2),(np.gradient(z)*20).round(1),(np.interp(s,d,t)-900).round(3)))
print(points.shape,points[0],points[-1])
Path('static/lab/valdrome.json').write_text(json.dumps(points.tolist())+'\n')
