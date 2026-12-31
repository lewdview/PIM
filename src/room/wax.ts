// @ts-nocheck
// The wax pack and the foil stick, moved from the live opener (waxEngine.ts) into the room: same paper, same folds.
import * as THREE from 'three';
import { tex } from './cards';

export const UNIT = 0.0345; // metres per paper unit: the folded front is 2 x 2.8 units
const PI = Math.PI;
export const T = { ends: [0.02, 0.26], right: [0.12, 0.36], left: [0.2, 0.46], go: 0.6, end: 1.25 };
let crumple; const crump = () => (crumple ??= tex('/data/gen1/wax/crumple.png', true));

const BOX = `float bx(vec2 p,vec2 c,vec2 h,float s){vec2 d=abs(p-c)-h;return (1.-smoothstep(-s,s,d.x))*(1.-smoothstep(-s,s,d.y));}`;
const PAPER_VS = `uniform vec2 ends,wings;uniform float puff,t,flat_;varying vec2 v;varying vec3 N,TX,TY,P;
vec2 bend(float s,float z,float L,float a,float r){float x=s-L;if(x<=0.)return vec2(s,z);float g=a<0.?-1.:1.,A=abs(a),th=min(x/r,A),y=x-th*r;
 vec2 T=vec2(cos(th),g*sin(th)),Nn=vec2(-g*sin(th),cos(th));return vec2(L+r*sin(th),g*r*(1.-cos(th)))+T*y+Nn*z;}
vec3 fold(vec2 s){vec3 p=vec3(s,0.);float in_=(1.-smoothstep(.2,1.,abs(s.x)))*(1.-smoothstep(.5,1.4,abs(s.y)));
 p.z-=puff*(.035+.05*in_)*step(abs(s.x),1.)*smoothstep(1.,.86,abs(s.x))*smoothstep(1.4,1.26,abs(s.y));
 p.z+=flat_*smoothstep(1.,1.5,max(abs(s.x),abs(s.y)/1.4))*(.05*sin(s.x*3.1+t*17.)*sin(s.y*2.3+t*11.)+.02*sin(s.x*7.+s.y*5.));
 vec2 a=bend(p.x,p.z,1.,wings.x,.03);p.x=a.x;p.z=a.y;a=bend(-p.x,p.z,1.,wings.y,.045);p.x=-a.x;p.z=a.y;
 float over=max(abs(s.y)-1.4,0.);p.x*=1.-.62*over*clamp((ends.x+ends.y)/6.28,0.,1.);
 a=bend(p.y,p.z,1.4,ends.x,.07);p.y=a.x;p.z=a.y;a=bend(-p.y,p.z,1.4,ends.y,.075);p.y=-a.x;p.z=a.y;return p;}
void main(){v=position.xy;vec3 p=fold(v),x=fold(v+vec2(.012,0))-p,y=fold(v+vec2(0,.012))-p;TX=normalize(normalMatrix*x);TY=normalize(normalMatrix*y);N=cross(TX,TY);N=length(N)>1e-3?normalize(N):vec3(0,0,1);
 vec4 q=modelViewMatrix*vec4(p,1.);P=q.xyz;gl_Position=projectionMatrix*q;}`;
const PAPER_FS = `varying vec2 v;varying vec3 N,TX,TY,P;uniform sampler2D print,crumple;uniform vec2 seed;uniform float wrapped,lit;${BOX}
void main(){vec3 c1=texture2D(crumple,v*.21+seed).rgb,c2=texture2D(crumple,v.yx*.52+seed.yx).rgb;vec2 q=abs(v);if(q.x>2.18-.02*c2.b||q.y>2.-.02*c1.b)discard;
 float fx=exp(-pow((q.x-1.02)/.05,2.)),fy=exp(-pow((q.y-1.45)/.06,2.));vec2 s=(c1.rg-.5)*.62+(c2.gr-.5)*.2;
 vec2 e=vec2(.93,1.29);float cd=max(q.x-e.x,q.y-e.y);vec2 ax=step(q.yx-e.yx,q.xy-e.xy)*sign(v);s+=wrapped*ax*.42*exp(-pow(cd/.018,2.));
 vec3 n=normalize(N-TX*s.x-TY*s.y);bool outer=!gl_FrontFacing;if(outer)n=-n;vec3 V=normalize(-P),r=reflect(-V,n);
 vec3 pr=pow(texture2D(print,vec2(.5-v.x/4.4,.5+v.y/4.04)).rgb,vec3(1./2.2));
 float cloud=texture2D(crumple,v*.09+seed.yx).b,crack=smoothstep(.16,.5,c1.b+c2.b*.35)+.55*max(fx,fy)*smoothstep(.25,.7,c2.r);vec3 c;
 if(outer){c=pr*pr*.25+pr*.8;c=mix(c,vec3(1.,.97,.93),.05+.10*smoothstep(0.,.3,cloud)+.34*clamp(crack,0.,1.));}else{c=mix(vec3(.98,.93,.84),pr,.13);c=mix(c,vec3(1.),.35*clamp(crack,0.,1.));}
 c*=.62+.42*max(dot(n,normalize(vec3(-.35,.6,.72))),0.);c*=1.-.16*(fx+fy)*(1.-wrapped*.3);
 float sheen=.34*bx(r.xy,vec2(-.32,.42),vec2(.22,.16),.14)+.22*bx(r.xy,vec2(.46,.05),vec2(.05,.55),.07)+.5*pow(max(dot(r,normalize(vec3(-.3,.5,.8))),0.),42.);
 c+=vec3(1.,.98,1.)*sheen*(outer?1.:.55);gl_FragColor=vec4(c*lit,1.);}`;
const seg = (a, x) => Math.max(0, Math.min(1, (x - a[0]) / (a[1] - a[0]))), back = (x, c = 1.9) => 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2, mix = (a, b, t) => a + (b - a) * t;

function sheetGeo() { // extra rows of points along the folds
  const line = (half, hinge, n) => { const a = []; for (let i = 0; i <= n; i++) a.push(-half + 2 * half * i / n); for (const g of [-1, 1]) for (let i = 0; i <= 26; i++) a.push(g * (hinge - 0.02 + i * 0.012)); return [...new Set(a.map((x) => +x.toFixed(4)))].filter((x) => Math.abs(x) <= half).sort((p, q) => p - q); };
  const xs = line(2.2, 1, 60), ys = line(2.02, 1.4, 54), v = [], ix = [];
  ys.forEach((y, j) => xs.forEach((x, i) => { v.push(x, y, 0); if (i < xs.length - 1 && j < ys.length - 1) { const a = j * xs.length + i, b = a + xs.length; ix.push(a, a + 1, b, a + 1, b + 1, b); } }));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); return g;
}
/** A sealed pack you can hold. `open(u)` plays the unwrap at time u; the cards inside are the caller's. */
export function makePack() {
  const mat = new THREE.ShaderMaterial({ vertexShader: PAPER_VS, fragmentShader: PAPER_FS, side: THREE.DoubleSide, uniforms: { ends: { value: new THREE.Vector2(PI, PI) }, wings: { value: new THREE.Vector2(PI, PI) }, puff: { value: 1 }, t: { value: 0 }, flat_: { value: 0 }, seed: { value: new THREE.Vector2(0.36, 0.59) }, wrapped: { value: 1 }, lit: { value: 1 }, print: { value: tex('/data/gen1/wax/sheet.jpg') }, crumple: { value: crump() } } });
  const o = new THREE.Group(), paper = new THREE.Mesh(sheetGeo(), mat), U = mat.uniforms;
  paper.scale.setScalar(UNIT); paper.rotation.y = PI; paper.frustumCulled = false; o.add(paper);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.012), new THREE.MeshBasicMaterial({ visible: false })); o.add(hit); o.hit = hit; o.paper = paper;
  /** How far two hands have pulled it, 0 to 1: the ends strain before it goes. */
  o.strain = (k) => { U.ends.value.set(PI - k * 0.5, PI - k * 0.4); U.wings.value.set(PI - k * 0.35, PI - k * 0.3); };
  o.open = (u, clock) => {
    const r = back(seg(T.right, u)), l = back(seg(T.left, u)), e = back(seg(T.ends, u)), out = seg([T.go, T.end], u);
    U.wings.value.set(mix(PI, 0.28, r) + 1.3 * out, mix(PI, 0.3, l) + 0.8 * out); U.ends.value.set(mix(PI, 0.26, e) + 1.1 * out, mix(PI, 0.3, e) - 0.5 * out);
    U.puff.value = Math.max(0, 1 - r); U.wrapped.value = Math.max(0, 1 - r); U.t.value = clock; U.flat_.value = Math.sin(PI * seg([T.ends[0], T.go + 0.25], u)) * 0.9;
    const q = out * out; paper.position.set(-0.03 * q, -0.34 * q + 0.02 * Math.sin(PI * Math.min(1, out * 1.6)), -0.05 * Math.min(1, out * 3)); paper.rotation.set(-1.1 * out, PI + 0.5 * out, q); paper.visible = out < 1;
  };
  o.dispose = () => { paper.geometry.dispose(); mat.dispose(); };
  return o;
}

// ---- The foil stick: rub it, the metal takes on colour, and it peels off the prize.
const STICK_VS = `uniform float half_,lift,L;const float A=2.2;varying vec2 v;varying vec3 N,E,F,P;
void main(){v=position.xy;vec3 p=vec3(v.x*A,v.y,lift);vec2 e=normalize(vec2(.8,-.6));vec3 E0=vec3(e,0.),F0=vec3(-e.y,e.x,0.);float x=dot(p.xy,e)-L,R=.24,th=0.;
 if(x>0.){th=min(x/R,3.14159);float al=x<R*3.14159?R*sin(th):-(x-R*3.14159);p+=E0*(al-x);p.z+=x<R*3.14159?R*(1.-cos(th)):2.*R;}
 N=normalize(normalMatrix*(vec3(0.,0.,1.)*cos(th)-E0*sin(th)));E=normalize(normalMatrix*(E0*cos(th)+vec3(0.,0.,1.)*sin(th)));F=normalize(normalMatrix*F0);vec4 q=modelViewMatrix*vec4(p,1.);P=q.xyz;gl_Position=projectionMatrix*q;}`;
const FOIL_FS = `varying vec2 v;varying vec3 N,E,F,P;uniform sampler2D relief,crumple,mask;uniform float cap;
vec3 temper(float t){vec3 c=vec3(.86,.88,.92);c=mix(c,vec3(1.,.8,.34),smoothstep(0.,.17,t));c=mix(c,vec3(.94,.45,.2),smoothstep(.17,.34,t));c=mix(c,vec3(.8,.15,.52),smoothstep(.34,.48,t));c=mix(c,vec3(.42,.17,.86),smoothstep(.48,.62,t));c=mix(c,vec3(.08,.4,1.),smoothstep(.62,.75,t));c=mix(c,vec3(.06,.88,.68),smoothstep(.75,.86,t));c=mix(c,vec3(.74,1.,.28),smoothstep(.86,.93,t));return mix(c,vec3(1.,.24,.58),smoothstep(.93,1.,t));}
${BOX}
vec3 env(vec3 r){vec2 p=r.xy;float g=mix(.17,.74,smoothstep(-.8,.9,p.y+p.x*.25));g*=.55+.75*smoothstep(-.3,.9,sin(p.x*7.+p.y*10.+.8));
 g+=1.15*bx(p,vec2(-.42,.48),vec2(.26,.2),.07)+.95*bx(p,vec2(.52,.1),vec2(.06,.6),.04)+.5*bx(p,vec2(0.,-.6),vec2(.6,.07),.05);return vec3(g);}
void main(){vec2 uv=v*.5+.5,w=v*vec2(2.2,1.);vec4 cr=texture2D(crumple,w*.3+.57),c2=texture2D(crumple,w.yx*.7+.71);vec4 k=texture2D(mask,uv);float press=k.r;vec3 rl=texture2D(relief,uv).rgb;
 vec2 s=((cr.rg-.5)*1.05+(c2.gr-.5)*.22)*mix(1.,.14,press);s-=(rl.rg-.5)*2.3*press;vec2 e=normalize(vec2(.8,-.6)),f=vec2(-e.y,e.x);
 vec3 n=normalize(N+E*dot(s,e)+F*dot(s,f));float bk=gl_FrontFacing?0.:1.;if(bk>.5)n=-n;vec3 V=normalize(-P),r=reflect(-V,n);
 float t=cap*min(1.,k.g*1.18)*min(1.,.1+1.12*rl.b);vec3 met=mix(temper(t),vec3(.72,.74,.78),bk*.85),c=env(r)*met;c+=met*.16*press*smoothstep(0.,.2,t);
 c+=pow(max(r.z*.25+r.y*.75-r.x*.45,0.),18.)*mix(vec3(1.),met,.35)*.9;c*=1.-.35*cr.b*(1.-press);c+=vec3(1.,.42,.12)*k.b*.34;c=c/(1.+c*.22)*1.16;gl_FragColor=vec4(c,1.);}`;
/** `n` is the prize's artwork, `heat` how far its metal colours (lib/waxFoils.ts). */
export function makeFoil(n, heat) {
  const M = 176, MY = 80, bytes = new Uint8Array(M * MY * 4), press = new Float32Array(M * MY), tint = press.slice(), hot = press.slice();
  const mask = new THREE.DataTexture(bytes, M, MY); mask.magFilter = mask.minFilter = THREE.LinearFilter; mask.needsUpdate = true;
  const o = new THREE.Group(), size = 0.026, geo = new THREE.PlaneGeometry(2.1, 2.1, 110, 50);
  const relief = tex(`/data/gen1/wax/r${n}.jpg`, true);
  const foil = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: STICK_VS, fragmentShader: FOIL_FS, side: THREE.DoubleSide, uniforms: { half_: { value: 1 }, lift: { value: 0.05 }, L: { value: 9 }, cap: { value: heat }, relief: { value: relief }, crumple: { value: crump() }, mask: { value: mask } } }));
  const slab = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 2), new THREE.MeshBasicMaterial({ map: tex(`/data/gen1/wax/p${n}.jpg`) }));
  slab.scale.setScalar(size); foil.scale.setScalar(size); foil.frustumCulled = false; o.add(slab, foil);
  o.hit = slab; o.n = n; let last = null, dirty = false; o.cover = 0;
  const dab = (x, y) => { const R = 0.36, cx = (x / 2.2 * 0.5 + 0.5) * M, cy = (y * 0.5 + 0.5) * MY, rx = R / 2.2 * 0.5 * M, ry = R * 0.5 * MY;
    for (let j = Math.max(0, cy - ry | 0); j < Math.min(MY, cy + ry + 1); j++) for (let i = Math.max(0, cx - rx | 0); i < Math.min(M, cx + rx + 1); i++) { const d = 1 - ((i - cx) / rx) ** 2 - ((j - cy) / ry) ** 2; if (d <= 0) continue; const q = j * M + i; press[q] = Math.min(1, press[q] + d * 0.24); tint[q] = Math.min(1, tint[q] + d * 0.1 * (1 - tint[q] * 0.6)); hot[q] = Math.min(1, hot[q] + d * 0.13); } dirty = true; };
  /** Rub at a point in the room. Returns how far the rub moved, for the sound. */
  o.rub = (world) => { const p = o.worldToLocal(world.clone()).divideScalar(size), x = p.x, y = p.y; if (Math.abs(x) > 2.4 || Math.abs(y) > 1.2) { last = null; return 0; } const f = last ?? [x, y], L = Math.hypot(x - f[0], y - f[1]), m = Math.max(1, Math.ceil(L / 0.06)); for (let i = 1; i <= m; i++) dab(f[0] + (x - f[0]) * i / m, f[1] + (y - f[1]) * i / m); last = [x, y]; return L; };
  o.lift = () => { last = null; };
  o.finish = (k) => { for (let i = 0; i < press.length; i++) { press[i] += (1 - press[i]) * k; if (tint[i] < 0.68) tint[i] += (0.68 - tint[i]) * k; } dirty = true; };
  o.peel = (k) => { foil.material.uniforms.L.value = k < 0.004 ? 9 : 2.9 - 6 * k; if (k > 0.55) { const w = (k - 0.55) * 0.3; foil.position.set(-w, w * 0.8, w * 0.4); } foil.visible = k < 0.99; };
  o.tick = (dt) => { let s = 0; for (let i = 0; i < hot.length; i++) { if (hot[i] > 0.004) { hot[i] *= Math.exp(-dt * 1.9); dirty = true; } s += press[i]; } o.cover = s / press.length; if (dirty) { for (let i = 0; i < hot.length; i++) { bytes[i * 4] = press[i] * 255; bytes[i * 4 + 1] = tint[i] * 255; bytes[i * 4 + 2] = hot[i] * 255; } mask.needsUpdate = true; dirty = false; } };
  return o;
}
