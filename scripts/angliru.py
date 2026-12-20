"""Rebuild from OSRM and IGN WCS downloads (numpy, scipy, rasterio, pyproj).
curl -fL 'https://router.project-osrm.org/route/v1/driving/-5.889647,43.233474;-5.92557,43.24272;-5.941752,43.22194?overview=full&geometries=geojson' > /tmp/osm.json
curl -fL 'https://servicios.idee.es/wcs-inspire/mdt?service=WCS&version=2.0.1&request=GetCoverage&coverageId=Elevacion4258_5&subset=Lat(43.21,43.26)&subset=Long(-5.96,-5.88)&format=image/tiff' > /tmp/ang.tif
"""
import json
from pathlib import Path
import numpy as np
from pyproj import Geod
import rasterio
from scipy.ndimage import gaussian_filter1d, map_coordinates

route = json.loads(Path('/tmp/osm.json').read_text())['routes'][0]
lon, lat = np.array(route['geometry']['coordinates']).T
dist = Geod(ellps='WGS84').inv(lon[:-1], lat[:-1], lon[1:], lat[1:])[2]
meters = np.r_[0, dist.cumsum()]
steps = np.arange(0, meters[-1], 5)
x, y = [np.interp(steps, meters, a) for a in (lon, lat)]
with rasterio.open('/tmp/ang.tif') as dem:
    col, row = ~dem.transform * (x, y)
    raw = map_coordinates(dem.read(1).astype(float), [row-.5, col-.5], order=1)
# Smooth integer elevation and hillside noise before deriving resistance.
height = gaussian_filter1d(raw, 5, mode='nearest')
grade = np.gradient(height, 5)*100
print(steps[-1],height[0],height[-1],height.max(),grade.min(),grade.max(),steps[grade.argmax()],np.diff(height).clip(0).sum())
print(np.round(height[::200]),np.round(grade[::100],1))
assert 12000 < steps[-1] < 13000 and 320 < height[0] < 370 and 1540 < height[-1] < 1590
points = np.column_stack((x.round(6),y.round(6),height.round(2),grade.round(1)))
Path('static/lab/angliru.json').write_text(json.dumps(points.tolist(),separators=(',',':'))+'\n')
