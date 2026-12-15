# Packs the mesh bytes into a lossless PNG (the host serves images, not raw binaries).
import numpy as np, json, os
from PIL import Image
D = '../public/data'
b = open(f'{D}/citadel.bin', 'rb').read(); n = len(b)
W = 2720; H = -(-n // (W * 3))
a = np.zeros(W * H * 3, np.uint8); a[:n] = np.frombuffer(b, np.uint8)
Image.fromarray(a.reshape(H, W, 3)).save(f'{D}/citadel.png', compress_level=6)
m = json.load(open(f'{D}/citadel.json')); m['bytes'] = n; json.dump(m, open(f'{D}/citadel.json', 'w'))
os.remove(f'{D}/citadel.bin'); print(W, H, n)
