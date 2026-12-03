// Tetti reali: atlante delle ortofoto AGEA 2024 (Regione del Veneto) ritagliate per ogni edificio
// da scripts/build-roofs.py. Le immagini diventano un'unica DataArrayTexture, e i materiali di
// tetti, tetti piani e LOD lontano la campionano quando il vertice ha l'attributo `ortho`
// (u, v, strato+1; 0 = nessuna foto). Vicino, la foto viene modulata dal disegno dei coppi.
import * as THREE from 'three';

export async function loadRoofAtlas(info, size, progress) {
  if (!info || !info.n) return null;
  const S = Math.min(size, info.size);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(S * S * 4 * info.n);
  for (let k = 0; k < info.n; k++) {
    const res = await fetch(`data/roofs/roofs-${k}.jpg`);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    ctx.drawImage(bmp, 0, 0, S, S);
    bmp.close?.();
    data.set(ctx.getImageData(0, 0, S, S).data, k * S * S * 4);
    progress?.((k + 1) / info.n);
  }
  const tex = new THREE.DataArrayTexture(data, S, S, info.n);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  // decodifica sRGB nello shader (le texture array 8 bit non sempre la fanno in hardware)
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// aggiunge al materiale Lambert il campionamento dell'ortofoto
export function patchOrtho(mat, atlas) {
  if (!atlas) return mat;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.roofAtlas = { value: atlas };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 ortho;\nvarying vec3 vOrtho;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOrtho = ortho;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler2DArray roofAtlas;\nvarying vec3 vOrtho;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      if (vOrtho.z > 0.5) {
        vec3 oc = sRGBTransferEOTF(texture(roofAtlas, vec3(vOrtho.xy, floor(vOrtho.z + 0.5) - 1.0))).rgb * 0.9;
        #ifdef USE_MAP
          // trama dei coppi da vicino, normalizzata sulla sua media (il colore resta quello della foto)
          vec3 tl = texture2D(map, vMapUv).rgb;
          vec3 ta = textureLod(map, vMapUv, 9.0).rgb;
          float k = clamp(dot(tl, vec3(0.333)) / max(dot(ta, vec3(0.333)), 0.03), 0.45, 1.7);
          oc *= mix(1.0, k, 0.45);
        #endif
        diffuseColor.rgb = oc;
      }`);
  };
  mat.customProgramCacheKey = () => 'ortho-roof';
  return mat;
}
