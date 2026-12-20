"""Use the IGN GeoTIFF from angliru.py. Pack heights in decimetres, north first."""
import json
from pathlib import Path
import numpy as np
import rasterio
from scipy.spatial import cKDTree

lab = Path("static/lab")
path = np.array(json.loads((lab / 'angliru.json').read_text()))
with rasterio.open('/tmp/ang.tif') as dem:
    z = dem.read(1)[::2, ::2].astype(float)
    row, col = np.indices(z.shape)
    x, y = dem.transform * (col * 2 + .5, row * 2 + .5)
scale = [81200, 111100]
distance, index = cKDTree(path[:, :2] * scale).query(np.stack([x,y],axis=-1)*scale)
# Carve the road corridor to keep the coarser terrain below the asphalt.
weight = np.clip((22-distance)/12,0,1)
z += weight * (path[index,2] - 1.15 - z)
# The renderer uses every second vertex. Lower triangles intersecting the
# asphalt, including the inside of hairpins where a higher road may be nearby.
mesh = z[::2, ::2]
samples = np.arange(0, len(path)-1, .2)
xyz = np.column_stack([np.interp(samples, np.arange(len(path)), a) for a in path.T[:3]])
tangent = np.gradient(xyz[:, :2], axis=0)*scale
normal = tangent[:, ::-1]*[-1,1]/np.maximum(.001,np.linalg.norm(tangent, axis=1)[:,None])
for offset in np.arange(-3, 3.1, .5):
    u,v = ~dem.transform * tuple((xyz[:,:2]+normal*offset/scale).T)
    i,j = (u-.5)/4, (v-.5)/4
    a,b = i.astype(int),j.astype(int)
    dx,dy = i-a,j-b
    h = (mesh[b,a]*(1-np.maximum(dx,dy)) + mesh[b+1,a+1]*np.minimum(dx,dy)
         + mesh[b,a+1]*np.maximum(dx-dy,0) + mesh[b+1,a]*np.maximum(dy-dx,0))
    cut = np.maximum(0,h-xyz[:,2]+.35)
    correction = np.zeros_like(mesh)
    for di,dj in [(0,0),(1,0),(0,1),(1,1)]:
        np.maximum.at(correction,(b+dj,a+di),cut)
    mesh -= correction
assert z.shape == (555,888)
np.rint(z*10).astype('<i2').tofile(lab/'assets/terrain.bin')

# Outer ridges. IGN WCS Elevacion4258_25, Lat(43.11,43.36), Long(-6.12,-5.72).
# PNOA-MA OI.OrthoimageCoverage (EPSG:4326), bbox -5.96,43.21,-5.88,43.26.
with rasterio.open('/tmp/hill.tif') as hills:
    ridge = hills.read(1)[::6, ::6]
    assert ridge.shape == (185, 296)
    ridge.astype('<i2').tofile(lab/'assets/ridges.bin')
