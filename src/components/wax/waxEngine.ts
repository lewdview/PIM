// @ts-nocheck
/**
 * waxEngine.ts: the wax pack opener. One tap unwraps the folded paper, the cards turn over one at a time, the
 * last one shakes when it's rare, and a foil stick waits behind a Legendary: rub it, the metal colours, peel it.
 *
 * WebGL draws the paper, the foil and the slab. The cards are ordinary elements that React puts in the `fan`.
 * Ported from the "Gen 1 wax pack" prototype. WaxPackOpener.tsx is the only thing that should use it.
 */
const ART='/data/gen1/wax/',BACK='/data/logos/gen1_back_bombshell.jpg';

export interface WaxCard { id: string; name: string; day: number; audioUrl: string; hit: boolean }
export interface WaxFoil { art: number; heat: number; name: string; paid: string }
export interface WaxOptions { cards: WaxCard[]; foils: WaxFoil[]; /** The printed wrapper: a shop pack says what's in one, and anything else can't. */ wrapper: 'pack' | 'single' | 'dedicated'; doneLabel: string; onDone: () => void; onFail: () => void }

/** Runs one pack inside `root`. Returns a function that stops it. */
export function runWaxPack(root: HTMLElement, opts: WaxOptions): () => void {
const {cards}=opts;

// Background colours, one set per song.
const PALETTES=[{bg:'#9a75e0',band:'#8c66d4',ink:'#1a0d2a'},{bg:'#c4d000',band:'#b4bf00',ink:'#12130a'},{bg:'#4a1a99',band:'#5723b0',ink:'#8df3ff'},{bg:'#e0187e',band:'#cd0f70',ink:'#1a0512'},{bg:'#272c94',band:'#3036aa',ink:'#b9ff55'}],HOME={bg:'#2b0b63',band:'#34107a',ink:'#fff0d2'};
// A Dedicated card keeps to gold on ink from start to finish.
const GOLD={bg:'#14041f',band:'#2a0c3a',ink:'#ffd76a'},gold=opts.wrapper=='dedicated';
const paint=p=>{const c=gold?GOLD:p;for(const i of['bg','band','ink'])root.style.setProperty('--'+i,c[i])};
const A=2.2,$=i=>root.querySelector(`[data-w="${i}"]`),cv=$('c') as HTMLCanvasElement,still=matchMedia('(prefers-reduced-motion:reduce)').matches;
{let s='';for(let r=780,i=0;r>0;r-=52,i++){let d='';for(let k=0;k<=180;k++){const t=k/180*6.2832,q=r+Math.min(1,r/250)*(20*Math.sin(9*t+i*.45)+11*Math.sin(5*t-i*.7));d+=(k?'L':'M')+(q*Math.cos(t)).toFixed(0)+' '+(q*Math.sin(t)).toFixed(0)}s+=`<path d="${d}Z" style="fill:var(${i%2?'--bg':'--band'})"/>`}$('rings').innerHTML=s}
const gl=cv.getContext('webgl2',{antialias:true,alpha:true});
if(!gl){opts.onFail();return()=>{}}

const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
const prog=(v,f)=>{const p=gl.createProgram();[[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]].forEach(([t,s])=>{const o=gl.createShader(t);gl.shaderSource(o,'#version 300 es\nprecision highp float;\n'+s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(o));gl.attachShader(p,o)});gl.bindAttribLocation(p,0,'q');gl.linkProgram(p);const u={};for(let i=0,n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i<n;i++){const a=gl.getActiveUniform(p,i).name;u[a]=gl.getUniformLocation(p,a)}return{p,u}};
// ---- Shaders: the foil's metal, and the pink slab beneath it
const VS=`in vec2 q;uniform vec2 fit,rot;uniform vec3 off;uniform float size,half_,lift,L;const float A=2.2;
out vec2 v;out vec3 N,E,F,P;
void main(){v=q*(half_-1.)*vec2(1./A,1.)+q;vec3 p=vec3(v.x*A,v.y,lift);
 vec2 e=normalize(vec2(.8,-.6));vec3 E0=vec3(e,0),F0=vec3(-e.y,e.x,0);float x=dot(p.xy,e)-L,R=.24,th=0.;
 float m=max((abs(v.x)-1.)*A+1.,abs(v.y));p.z-=.05*smoothstep(.96,1.07,m)*step(.001,lift);
 if(x>0.){th=min(x/R,3.14159);float al=x<R*3.14159?R*sin(th):-(x-R*3.14159);
  p+=E0*(al-x);p.z+=x<R*3.14159?R*(1.-cos(th)):2.*R;}
 float cx=cos(rot.x),sx=sin(rot.x),cy=cos(rot.y),sy=sin(rot.y);
 mat3 M=mat3(cy,0,-sy, 0,1,0, sy,0,cy)*mat3(1,0,0, 0,cx,sx, 0,-sx,cx);
 N=M*(vec3(0,0,1)*cos(th)-E0*sin(th));E=M*(E0*cos(th)+vec3(0,0,1)*sin(th));F=M*F0;
 P=M*p*size+off;float w=1.-P.z*.22;gl_Position=vec4(P.xy*fit,-P.z*.3*w,w);}`;
const cardP=prog(VS,`in vec2 v;in vec3 N,E,F,P;out vec4 o;uniform sampler2D cover;uniform float under;
void main(){vec3 c=texture(cover,v*.5+.5).rgb;float x=dot(v*vec2(2.2,1.),normalize(vec2(.8,-.6)))-under;
 c*=mix(1.,smoothstep(-.1,.75,x)*.75+.25,step(-3.,under));
 vec3 n=normalize(N),r=reflect(-normalize(vec3(-P.xy*.3,1)),n);
 c+=.16*pow(max(0.,1.-abs(r.x*.8+r.y-.25)*2.2),3.);
 vec2 q=vec2((abs(v.x)-1.)*2.2+1.,abs(v.y));if(length(max(q-.86,0.))>.14)discard;o=vec4(c*(.86+.2*(n.y*.8-n.x*.5+.6)),1);}`);
const foilP=prog(VS,`in vec2 v;in vec3 N,E,F,P;out vec4 o;
uniform sampler2D relief,crumple,mask;uniform vec3 bg;uniform vec2 seed,rub;uniform float cap,touch;
vec3 temper(float t){vec3 s[9]=vec3[9](vec3(.86,.88,.92),vec3(1.,.8,.34),vec3(.94,.45,.2),vec3(.8,.15,.52),vec3(.42,.17,.86),vec3(.08,.4,1.),vec3(.06,.88,.68),vec3(.74,1.,.28),vec3(1.,.24,.58));
 float k[9]=float[9](0.,.17,.34,.48,.62,.75,.86,.93,1.);vec3 c=s[0];for(int i=1;i<9;i++)c=mix(c,s[i],smoothstep(k[i-1],k[i],t));return c;}
float bx(vec2 p,vec2 c,vec2 h,float s){vec2 d=abs(p-c)-h;return (1.-smoothstep(-s,s,d.x))*(1.-smoothstep(-s,s,d.y));}
vec3 env(vec3 r){vec2 p=r.xy;float g=mix(.17,.74,smoothstep(-.8,.9,p.y+p.x*.25));
 g*=.55+.75*smoothstep(-.3,.9,sin(p.x*7.+p.y*10.+.8));
 g+=1.15*bx(p,vec2(-.42,.48),vec2(.26,.2),.07)+.95*bx(p,vec2(.52,.1),vec2(.06,.6),.04)+.5*bx(p,vec2(0.,-.6),vec2(.6,.07),.05);
 return vec3(g)+bg*.38*smoothstep(.15,-.75,p.y);}
void main(){vec2 uv=v*.5+.5,w=v*vec2(2.2,1.);vec4 cr=texture(crumple,w*.3+seed),c2=texture(crumple,w.yx*.7+seed.yx);
 vec2 mq=vec2((abs(v.x)-1.)*2.2+1.,abs(v.y));float m=max(mq.x,mq.y);if(m>1.035+.03*cr.r)discard;
 vec4 k=texture(mask,uv);float in_=1.-smoothstep(.985,1.,m);float press=k.r*in_;
 vec3 rl=texture(relief,uv).rgb;
 vec2 s=((cr.rg-.5)*1.55+(c2.gr-.5)*.3)*mix(1.,.14,press);
 s-=(rl.rg-.5)*2.3*press;
 vec2 ax=step(mq.yx,mq.xy)*sign(v);
 s+=ax*(.9*smoothstep(.965,1.,m)*(1.-smoothstep(1.,1.03,m)));
 vec2 d=w-rub;float dl=length(d);s-=touch*d/.2*.55*exp(-dl*dl/.03);
 vec2 e=normalize(vec2(.8,-.6)),f=vec2(-e.y,e.x);
 vec3 n=normalize(N+E*dot(s,e)+F*dot(s,f));float back=gl_FrontFacing?0.:1.;if(back>.5)n=-n;
 vec3 V=normalize(vec3(-P.xy*.38,1.)),r=reflect(-V,n);
 float t=cap*min(1.,k.g*1.18)*in_*min(1.,.1+1.12*rl.b);vec3 met=mix(temper(t),vec3(.72,.74,.78),back*.85);
 vec3 c=env(r)*met;
 float lum=dot(met,vec3(.3,.6,.1));c+=met*.16*press*smoothstep(.0,.2,t);   // coloured oxide keeps some body in shadow
 c+=pow(max(r.z*.25+r.y*.75-r.x*.45,0.),18.)*mix(vec3(1),met,.35)*.9;
 c*=1.-.35*cr.b*(1.-press);
 c+=vec3(1.,.42,.12)*k.b*.34*in_;
 c=c/(1.+c*.22)*1.16;o=vec4(c,1);}`);

const paperP=prog(`in vec2 q;uniform vec2 fit,ends,wings;uniform vec3 rot,off;uniform float size,puff,t,flat_;out vec2 v;out vec3 N,TX,TY,P;out float D;
// bend a coordinate s (with height z) round a hinge at L, by angle a
vec2 bend(float s,float z,float L,float a,float r){float x=s-L;if(x<=0.)return vec2(s,z);float g=a<0.?-1.:1.,A=abs(a),th=min(x/r,A),y=x-th*r;
 vec2 T=vec2(cos(th),g*sin(th)),Nn=vec2(-g*sin(th),cos(th));return vec2(L+r*sin(th),g*r*(1.-cos(th)))+T*y+Nn*z;}
vec3 fold(vec2 s){vec3 p=vec3(s,0.);float in_=(1.-smoothstep(.2,1.,abs(s.x)))*(1.-smoothstep(.5,1.4,abs(s.y)));
 p.z-=puff*(.035+.05*in_)*step(abs(s.x),1.)*smoothstep(1.,.86,abs(s.x))*smoothstep(1.4,1.26,abs(s.y));
 p.z+=flat_*smoothstep(1.,1.5,max(abs(s.x),abs(s.y)/1.4))*(.05*sin(s.x*3.1+t*17.)*sin(s.y*2.3+t*11.)+.02*sin(s.x*7.+s.y*5.));
 vec2 a=bend(p.x,p.z,1.,wings.x,.03);p.x=a.x;p.z=a.y;
 a=bend(-p.x,p.z,1.,wings.y,.045);p.x=-a.x;p.z=a.y;
 float over=max(abs(s.y)-1.4,0.);p.x*=1.-.62*over*clamp((ends.x+ends.y)/6.28,0.,1.);
 a=bend(p.y,p.z,1.4,ends.x,.07);p.y=a.x;p.z=a.y;
 a=bend(-p.y,p.z,1.4,ends.y,.075);p.y=-a.x;p.z=a.y;return p;}
mat3 R(vec3 r){float a=cos(r.x),b=sin(r.x),c=cos(r.y),d=sin(r.y),e=cos(r.z),f=sin(r.z);return mat3(e,f,0,-f,e,0,0,0,1)*mat3(c,0,-d,0,1,0,d,0,c)*mat3(1,0,0,0,a,b,0,-b,a);}
void main(){v=q*vec2(2.2,2.02);vec3 p=fold(v),x=fold(v+vec2(.012,0))-p,y=fold(v+vec2(0,.012))-p;mat3 M=R(rot);TX=M*normalize(x);TY=M*normalize(y);N=cross(TX,TY);N=length(N)>1e-3?normalize(N):vec3(0,0,1);D=p.z;
 P=M*p*size+off;float w=1.-P.z*.22;gl_Position=vec4(P.xy*fit,-P.z*.3*w,w);}`,
`in vec2 v;in vec3 N,TX,TY,P;in float D;out vec4 o;uniform sampler2D print,crumple;uniform vec2 seed;uniform float wrapped;
float bx(vec2 p,vec2 c,vec2 h,float s){vec2 d=abs(p-c)-h;return (1.-smoothstep(-s,s,d.x))*(1.-smoothstep(-s,s,d.y));}
void main(){vec3 c1=texture(crumple,v*.21+seed).rgb,c2=texture(crumple,v.yx*.52+seed.yx).rgb;
 vec2 q=abs(v);if(q.x>2.18-.02*c2.b||q.y>2.0-.02*c1.b)discard;
 float fx=exp(-pow((q.x-1.02)/.05,2.)),fy=exp(-pow((q.y-1.45)/.06,2.));
 vec2 s=(c1.rg-.5)*.62+(c2.gr-.5)*.2;
 // the cards inside press their outline into the paper
 vec2 e=vec2(.93,1.29);float cd=max(q.x-e.x,q.y-e.y);vec2 ax=step(q.yx-e.yx,q.xy-e.xy)*sign(v);s+=wrapped*ax*.42*exp(-pow(cd/.018,2.));
 vec3 n=normalize(N-TX*s.x-TY*s.y);bool outer=!gl_FrontFacing;if(outer)n=-n;
 vec3 V=normalize(vec3(-P.xy*.38,1.)),r=reflect(-V,n);
 vec2 uv=vec2(.5-v.x/4.4,.5+v.y/4.04);vec3 pr=texture(print,uv).rgb;
 float cloud=texture(crumple,v*.09+seed.yx).b,crack=smoothstep(.16,.5,c1.b+c2.b*.35)+.55*max(fx,fy)*smoothstep(.25,.7,c2.r);
 vec3 c;
 if(outer){c=pr*pr*.25+pr*.8;c=mix(c,vec3(1.,.97,.93),.05+.10*smoothstep(.0,.3,cloud)+.34*clamp(crack,0.,1.));}
 else{c=mix(vec3(.98,.93,.84),pr,.13);c=mix(c,vec3(1.),.35*clamp(crack,0.,1.));}
 float l=.62+.42*max(dot(n,normalize(vec3(-.35,.6,.72))),0.);c*=l;
 c*=1.-.16*(fx+fy)*(1.-wrapped*.3);
 float sheen=.34*bx(r.xy,vec2(-.32,.42),vec2(.22,.16),.14)+.22*bx(r.xy,vec2(.46,.05),vec2(.05,.55),.07)+.5*pow(max(dot(r,normalize(vec3(-.3,.5,.8))),0.),42.);
 c+=vec3(1.,.98,1.)*sheen*(outer?1.:.55);o=vec4(c,1);}`);
const slabP=prog(`in vec2 q;uniform vec2 fit;uniform vec3 rot,off,at;uniform float size,spin;uniform vec2 half_;out vec2 v;out float l;mat3 R(vec3 r){float a=cos(r.x),b=sin(r.x),c=cos(r.y),d=sin(r.y),e=cos(r.z),f=sin(r.z);return mat3(e,f,0,-f,e,0,0,0,1)*mat3(c,0,-d,0,1,0,d,0,c)*mat3(1,0,0,0,a,b,0,-b,a);}
void main(){v=q;vec2 p=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*q*half_;mat3 M=R(rot);l=M[2].z;vec3 P=M*(vec3(p,0)+at)*size+off;float w=1.-P.z*.22;gl_Position=vec4(P.xy*fit,-P.z*.3*w,w);}`,
`in vec2 v;in float l;out vec4 o;uniform sampler2D cover;void main(){o=vec4(texture(cover,v*.5+.5).rgb*(.55+.45*abs(l)),1);}`);
const shadeP=prog(`in vec2 q;out vec2 v;uniform vec2 fit;uniform vec3 off;uniform float size;void main(){v=q*vec2(2.9,2.4);gl_Position=vec4((v*size+off.xy+vec2(.06,-.12)*size)*fit,.9,1);}`,`in vec2 v;out vec4 o;uniform float k;uniform vec2 hs;void main(){vec2 d=abs(v)-hs;float s=length(max(d,0.))+min(max(d.x,d.y),0.);o=vec4(.05,.0,.13,1.)*(k*.6*(1.-smoothstep(-.1,.55,s)));o.rgb*=1.;}`);
// ---- Geometry and textures
const quad=gl.createVertexArray();gl.bindVertexArray(quad);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
const GX=150,GY=70,vs=[],ix=[];for(let y=0;y<=GY;y++)for(let x=0;x<=GX;x++){vs.push(x/GX*2-1,y/GY*2-1);if(x<GX&&y<GY){const a=y*(GX+1)+x;ix.push(a,a+1,a+GX+1,a+1,a+GX+2,a+GX+1)}}
const grid=gl.createVertexArray();gl.bindVertexArray(grid);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vs),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(ix),gl.STATIC_DRAW);
const line=(half,hinge,n)=>{const a=[];for(let i=0;i<=n;i++)a.push(-1+2*i/n);for(const g of[-1,1])for(let i=0;i<=26;i++)a.push(g*(hinge-.02+i*.012)/half);return[...new Set(a.map(x=>+x.toFixed(5)))].filter(x=>Math.abs(x)<=1).sort((a,b)=>a-b)};
const px=line(2.2,1,72),py=line(2.02,1.4,66),pv=[],pi=[];py.forEach((y,j)=>px.forEach((x,i)=>{pv.push(x,y);if(i<px.length-1&&j<py.length-1){const a=j*px.length+i,b=a+px.length;pi.push(a,a+1,b,a+1,b+1,b)}}));
const sheet=gl.createVertexArray();gl.bindVertexArray(sheet);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(pv),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(pi),gl.STATIC_DRAW);
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
const aniso=gl.getExtension('EXT_texture_filter_anisotropic');
const load=(src,wrap)=>new Promise((ok,no)=>{const i=new Image;i.onload=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,i);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);if(aniso)gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,8);for(const a of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,a,wrap?gl.REPEAT:gl.CLAMP_TO_EDGE);ok(t)};i.onerror=no;i.src=src});
const M=176,MY=80,N=M*MY,bytes=new Uint8Array(N*4),press=new Float32Array(N),tint=new Float32Array(N),hot=new Float32Array(N),maskT=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,maskT);
for(const[a,b]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,a,b);
const sendMask=()=>{for(let i=0;i<N;i++){bytes[i*4]=press[i]*255;bytes[i*4+1]=tint[i]*255;bytes[i*4+2]=hot[i]*255}gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.bindTexture(gl.TEXTURE_2D,maskT);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,M,MY,0,gl.RGBA,gl.UNSIGNED_BYTE,bytes);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true)};
// ---- Sound: paper and foil crackle, and the rare card's song clearing as you rub
let ac,cg,bp,master,song:HTMLAudioElement|null=null,songFor='',soundOn=true;
const audio=()=>{if(ac){if(ac.state=='suspended')ac.resume();return}const X=window.AudioContext||window.webkitAudioContext;if(!X)return;ac=new X;master=ac.createGain();master.gain.value=soundOn?1:0;master.connect(ac.destination);
 const n=ac.createBuffer(1,ac.sampleRate*2,ac.sampleRate),d=n.getChannelData(0);let g=0;for(let i=0;i<d.length;i++){if(Math.random()<.0016)g=Math.random();g*=.993;d[i]=(Math.random()*2-1)*(g*.95+.05)}
 const s=ac.createBufferSource();s.buffer=n;s.loop=true;bp=ac.createBiquadFilter();bp.type='bandpass';bp.frequency.value=1600;bp.Q.value=.6;cg=ac.createGain();cg.gain.value=0;s.connect(bp).connect(cg).connect(master);s.start()};
const stopSong=()=>{songFor='';if(song){song.pause();song=null}};
const playSong=c=>{audio();if(!c.audioUrl||songFor==c.id)return;stopSong();songFor=c.id;song=new Audio(c.audioUrl);song.muted=!soundOn;song.volume=.8;song.play().catch(()=>{})};
$('snd').onclick=()=>{soundOn=!soundOn;audio();if(master)master.gain.value=soundOn?1:0;if(song)song.muted=!soundOn;$('snd').textContent=soundOn?'Sound on':'Sound off';$('snd').setAttribute('aria-pressed',soundOn)};
// ---- State: sealed, unwrap, deal, press, finish, ready, lift, prize
let foilNo=0,mode='sealed',down=null,cover=0,peel=0,peelTo=0,grow=0,auto=-1,fin=0,speed=0,touch=0,rub=[0,0],tilt=[0,0],aim=[0,0],fit=[1,1],W,H,k=.3,cy=0,pk=.4,py0=0,clock=0,tick=0,dirty=true,crumpleT,printT,cT=[],rT=[],backT,u=0,arrive=0,squeeze=0,cues=[],idx=0,busy=false,spin=0,mid=0,tip=0;
const say=(t,b)=>{$('hint').textContent=t;if(b)$('go').textContent=b};
const last=()=>cards.length-1;
const fresh=()=>{press.fill(0);tint.fill(0);hot.fill(0);dirty=true;cover=peel=peelTo=grow=fin=u=arrive=spin=0;auto=-1;mode='sealed';idx=0;busy=false;stopSong();cv.className='';paint(HOME);$('rays').className='soft';$('fan').className='';
 [...$('fan').children].forEach(e=>e.classList.remove('up','charge','drag'));lay();
 say(gold?'You hit every note. This one is yours.':'Tap to open. Drag to spin it.',gold?'Open it':'Open the pack')};
// Where every card sits: in the opened pack, centre stage, in the row of seen cards, or fanned above the foil.
const lay=()=>{const w=innerWidth,h=innerHeight,foot=root.querySelector('footer').offsetHeight,row=Math.min(w*.115,h*.062,54),rh=row*1.4,B=Math.round(Math.min(w*.86,(h-foot-62-rh-20)/1.4,430)),H=B*1.4,cb=62+rh+12+H/2,f=[...$('fan').children],fan=fanW(),gap=Math.min((w-fan*1.4-24)/4,fan*1.02);
 $('fan').style.setProperty('--c',B+'px');$('rays').style.top=(mode=='cards'?cb:h/2-(foil()?cy:py0)*unit)+'px';mid=(h/2-cb)/unit;
 const put=(e,x,y,z,r,o)=>{e.style.transform=`translate(${x}px,${y-H/2}px) rotate(${r}deg) scale(${z/B})`;e.style.zIndex=o};
 f.forEach((e,i)=>{const o=i-(f.length-1)/2;if(mode=='cards'){if(i<idx)put(e,o*(row+8),60+rh/2,row,0,i);else if(i==idx)put(e,0,cb,B,0,20);else put(e,(i%2?1:-1)*3,cb+3,B*.98,(i%2?1:-1)*(.8+.4*(i-idx)),19-i)}
  else if(foil())put(e,o*gap-fan*.06,74+Math.abs(o)*7+fan*.7,fan*(i==f.length-1?1.1:1),o*4,i);else put(e,0,h/2-py0*unit,pk*unit*OPEN*1.8,(i%2?1:-1)*1.5,19-i)})};
const fanW=()=>Math.min(innerWidth*.235,innerHeight*.17,140);
const foil=()=>mode!='sealed'&&mode!='unwrap'&&mode!='cards';
// One tap runs the whole unwrap. Times are in seconds.
const OPEN=.6,T={flip:[.07,.42],ends:[.26,.48],right:[.38,.58],left:[.44,.66],go:.92,end:1.34};
const unwrap=()=>{if(mode!='sealed')return;mode='unwrap';spin=Math.atan2(Math.sin(spin),Math.cos(spin));u=still?T.go-.01:0;audio();if(navigator.vibrate)navigator.vibrate([12,150,18,60,18]);say(`${cards.length} card${cards.length===1?"":"s"} inside.`,'Next card');
 cues=[[0,()=>bump(.4)],[T.ends[0],()=>snap(1)],[T.right[0],()=>snap(.8)],[T.left[0],()=>snap(.9)],[T.go,()=>{snap(.6);$('fan').className='on';mode='cards';lay();$('rays').className='';setTimeout(()=>show(0),still?0:200)}]]};
// Turn a card over: its art, its colours, its song. The rare one winds up first.
const show=i=>{const c=cards[i],e=$('fan').children[i],turn=()=>{e.classList.remove('charge');e.classList.add('up');paint(PALETTES[c.day%5]);snap(c.hit?1:.45);if(c.hit){$('rays').className='on';if(navigator.vibrate)navigator.vibrate([30,40,60])}playSong(c);
  const end=i==last();say(end&&opts.foils.length?`${c.name}. Look behind it.`:end?gold?`${c.name}. Somebody has this song.`:`${c.name}. That's the pack.`:`${c.name}. Card ${i+1} of ${cards.length}`,end&&opts.foils.length?'Look behind it':end?opts.doneLabel:'Next card');setTimeout(()=>busy=false,c.hit?450:120)};
 busy=true;if(c.hit&&!still){stopSong();say('Last card.');e.classList.add('charge');bump(.8);if(navigator.vibrate)navigator.vibrate([10,60,14,50,18,40,24,30,30]);setTimeout(turn,620)}else setTimeout(turn,still?0:90)};
// The foil stick. A pack with two Legendaries has two.
const stick=()=>{press.fill(0);tint.fill(0);hot.fill(0);dirty=true;cover=peel=peelTo=fin=grow=0;auto=-1;tick=0;mode='deal';lay();cv.className='live';$('rays').className='soft';snap(.8);say(foilNo?'And another foil stick! Rub it.':'You got a foil stick! Rub it.','Rub it for me')};
const go_=()=>{if(foilNo+1<opts.foils.length){foilNo++;stick()}else opts.onDone()};
const next=()=>{if(busy||mode!='cards')return;if(idx<last()){idx++;lay();show(idx);return}
 if(!opts.foils.length){opts.onDone();return}
 stick()};
const snap=v=>{bump(v);if(!ac)return;const t=ac.currentTime,o=ac.createOscillator(),g=ac.createGain();o.frequency.setValueAtTime(260*v+90,t);o.frequency.exponentialRampToValueAtTime(60,t+.07);g.gain.setValueAtTime(.35*v,t);g.gain.exponentialRampToValueAtTime(.001,t+.09);o.connect(g).connect(master);o.start(t);o.stop(t+.1)};
const bump=v=>speed=Math.max(speed,v);
let unit=1;
const dab=(x,y)=>{const R=.36,cx=(x/A*.5+.5)*M,cY=(y*.5+.5)*MY,rx=R/A*.5*M,ry=R*.5*MY;
 for(let j=Math.max(0,cY-ry|0);j<Math.min(MY,cY+ry+1);j++)for(let i=Math.max(0,cx-rx|0);i<Math.min(M,cx+rx+1);i++){const d=1-((i-cx)/rx)**2-((j-cY)/ry)**2;if(d<=0)continue;const q=j*M+i;press[q]=Math.min(1,press[q]+d*.2);tint[q]=Math.min(1,tint[q]+d*.075*(1-tint[q]*.6));hot[q]=Math.min(1,hot[q]+d*.13)}dirty=true};
const stroke=(x,y)=>{const dx=x-rub[0],dy=y-rub[1],L=Math.hypot(dx,dy),m=Math.ceil(L/.06);for(let i=1;i<=m;i++)dab(rub[0]+dx*i/m,rub[1]+dy*i/m);rub=[x,y];bump(Math.min(1,speed+L));if(L>.08&&down&&navigator.vibrate&&Math.random()<.3)navigator.vibrate(4)};
const loc=e=>[(e.clientX-innerWidth/2)/unit/k,((innerHeight/2-e.clientY)/unit-cy)/k];
const lift=()=>{mode='lift';peelTo=1;say('')};
const act=()=>{audio();if(mode=='sealed')unwrap();else if(mode=='cards')next();else if(mode=='deal'||mode=='press'){if(auto<0){mode='press';auto=0;rub=[-A,.8];say('Watch the metal colour up.','Let me do it')}else{auto=-1;say('Keep rubbing.','Rub it for me')}}else if(mode=='ready')lift();else if(mode=='prize')go_()};
$('go').onclick=act;
const st=$('stage');
let sx=0,sy=0,far=0;
st.onpointerdown=e=>{st.setPointerCapture(e.pointerId);audio();sx=e.clientX;sy=e.clientY;far=0;down='stage';if(mode=='sealed')squeeze=1;};
st.onpointermove=e=>{aim=[e.clientX/innerWidth*2-1,1-e.clientY/innerHeight*2];if(down!='stage')return;const dx=e.clientX-sx,dy=e.clientY-sy;far=Math.max(far,Math.hypot(dx,dy));
 if(mode=='sealed'&&far>8){squeeze=0;spin=dx/innerWidth*7;bump(.12)}
 if(mode=='cards'&&!busy&&far>8){const f=$('fan').children[idx];f.classList.add('drag');lay();f.style.transform=`translate(${dx}px,${dy}px) rotate(${dx*.04}deg) `+f.style.transform}};
st.onpointerup=()=>{if(down!='stage')return;down=null;squeeze=0;if(mode=='sealed'){if(far<9)unwrap();return}if(mode!='cards')return;$('fan').children[idx].classList.remove('drag');if(!busy&&(far<9||far>50))next();else lay()};
st.onpointercancel=()=>{down=null;squeeze=0;if(mode=='cards'){$('fan').children[idx].classList.remove('drag');lay()}};
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);const p=loc(e);audio();if((mode=='deal'||mode=='press')&&grow>.6&&Math.abs(p[0])<A+.3&&Math.abs(p[1])<1.35){mode='press';if(auto>=0)$('go').textContent='Rub it for me';auto=-1;down='rub';rub=p;dab(...p);say('Keep rubbing.')}else if(mode=='ready'){down='peel';rub=p}};
cv.onpointermove=e=>{const p=loc(e);aim=[Math.max(-1,Math.min(1,p[0]*.4)),Math.max(-1,Math.min(1,p[1]*.6))];if(down=='rub')for(const c of(e.getCoalescedEvents?.().length?e.getCoalescedEvents():[e]))stroke(...loc(c));if(down=='peel'){const q=Math.min(1,Math.hypot(p[0]-rub[0],p[1]-rub[1])/4);bump(Math.abs(q-peelTo)*6);peelTo=q}};
cv.onpointerup=cv.onpointercancel=()=>{if(down=='peel'){if(peelTo>.25)lift();else peelTo=.07}down=null};
// ---- Drawing
const use=(P,set)=>{gl.useProgram(P.p);for(const q in set){const v=set[q],u=P.u[q];if(u===undefined)continue;if(typeof v=='number')gl.uniform1f(u,v);else gl['uniform'+v.length+'fv'](u,v)}};
const tex=(P,m,i,t)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(P.u[m],i)};
const drawFoil=o=>{const p=opts.foils[foilNo];use(foilP,{...o,half_:1.07,lift:.05,bg:hex('#d8cfe0'),seed:[.57,.71],rub,touch,cap:p.heat});tex(foilP,'relief',0,rT[p.art]);tex(foilP,'crumple',1,crumpleT);tex(foilP,'mask',2,maskT);gl.activeTexture(gl.TEXTURE0);gl.bindVertexArray(grid);gl.drawElements(gl.TRIANGLES,ix.length,gl.UNSIGNED_SHORT,0)};
const size=()=>{const d=Math.min(devicePixelRatio||1,2),w=innerWidth,h=innerHeight;W=cv.width=Math.round(w*d);H=cv.height=Math.round(h*d);gl.viewport(0,0,W,H);unit=Math.min(w,h)/2;fit=[unit/(w/2),unit/(h/2)];
 const foot=root.querySelector('footer').offsetHeight,fan=74+fanW()*1.4+42,room=h-foot-fan;k=Math.min(w*.44/A,350/A,room*.44)/unit;cy=(h/2-(fan+room/2))/unit;pk=Math.min(w*.41,(h-foot-84)*.335,300)/unit;py0=(foot-62)/2/unit;if($('fan').children.length)lay()};
addEventListener('resize',size);
const ease=x=>x*x*(3-2*x),mix=(a,b,t)=>a+(b-a)*t;
const step=dt=>{clock+=still?0:dt;arrive=Math.min(1,arrive+dt*(still?9:1.15));if(mode=='sealed'&&down!='stage'){spin=Math.atan2(Math.sin(spin),Math.cos(spin));spin*=Math.exp(-dt*5)}if(mode!='sealed')u+=dt;while(cues.length&&u>=cues[0][0])cues.shift()[1]();
 if(foil())grow=Math.min(1,grow+dt*(still?9:2.7));
 if(auto>=0&&grow==1){const p=Math.min(1,auto+=dt/5),rows=5,q=p*rows,r=Math.min(rows-1,q|0),f=q-r;stroke((r%2?1-2*f:2*f-1)*A,.82-r*.41);aim=[rub[0]*.3,rub[1]*.4];if(p>=1)auto=-1}
 let any=0;for(let i=0;i<N;i++)if(hot[i]>.004){hot[i]*=Math.exp(-dt*1.9);any=1}else hot[i]=0;if(any)dirty=true;
 if(mode=='press'&&(tick+=dt)>.1){tick=0;let s=0;for(let i=0;i<N;i++)s+=press[i];cover=s/N;if(cover>.92){mode='finish';fin=0;auto=-1;down=null}}
 if(mode=='finish'){fin+=dt/.9;cover=mix(cover,1,Math.min(1,dt*5));for(let i=0;i<N;i++){press[i]+=(1-press[i])*Math.min(1,dt*4);if(tint[i]<.68)tint[i]+=(.68-tint[i])*Math.min(1,dt*4)}dirty=true;if(fin>=1){mode='ready';peelTo=.07;say(`You got ${opts.foils[foilNo].name}. Peel it.`,'Peel the foil')}}
 peel+=(peelTo-peel)*Math.min(1,dt*(mode=='lift'?2.6:12));if(mode=='lift')bump(.5*(1-peel));
 if(mode=='lift'&&peel>.97){mode='prize';const im=new Image;im.src=`${ART}p${opts.foils[foilNo].art}.jpg`;im.alt=opts.foils[foilNo].name;$('won').append(im);$('rays').className='on';say(`Yours: ${opts.foils[foilNo].name}. ${opts.foils[foilNo].paid}`,foilNo+1<opts.foils.length?'Next foil':opts.doneLabel)}
 speed*=Math.exp(-dt*7);touch+=((down=='rub'||auto>=0?1:0)-touch)*Math.min(1,dt*14);
 const g=down=='rub'||auto>=0?.08:.3,sw=still?0:.06;for(let i=0;i<2;i++)tilt[i]+=((i?-aim[1]*g+Math.sin(clock*.7)*sw:aim[0]*g+Math.cos(clock*.9)*sw)-tilt[i])*Math.min(1,dt*6);
 if(ac){const t=ac.currentTime,c=mode=='prize'||mode=='lift'||mode=='cards'?1:Math.min(1,cover);if(song)song.volume=.25+.55*c;cg.gain.setTargetAtTime(speed*.55,t,.02);bp.frequency.setTargetAtTime(mode=='sealed'||mode=='unwrap'||grow<1?1700:5200,t,.05)}
 if(dirty){sendMask();dirty=false}};
const seg=(a,x=u)=>Math.max(0,Math.min(1,(x-a[0])/(a[1]-a[0]))),back=(x,c=1.9)=>1+(c+1)*(x-1)**3+c*(x-1)**2,PI=Math.PI;
// the folded sheet, its cards, and the stick lying on top
const drawPack=()=>{const f=ease(seg(T.flip)),open=back(seg(T.ends)),r=back(seg(T.right)),l=back(seg(T.left)),out=seg([T.go,T.end]),q=out*out,pop=back(Math.min(1,arrive*1.5),1.4),twirl=(1-arrive)**3*PI*2;
 const g=mode=='sealed'?.36:.12,hop=Math.sin(PI*seg([.0,.44]))*.16,sq=mode=='sealed'?squeeze*.05:.07*Math.sin(PI*seg([0,.1]));
 const size=pk*mix(1,OPEN,ease(seg([.2,.6])))*(1-sq)*(.6+.4*pop),rot=[tilt[1]*g/.3-.22*Math.sin(PI*f),(PI+spin)*(1-f)+twirl+tilt[0]*g/.3+(still?0:.10*Math.sin(clock*.8)*(1-f)),.03*(1-f)+.05*Math.sin(PI*f)],off=[0,py0+hop+(1-pop)*.9,0];
 const w=[mix(PI,.28,r),mix(PI,.30,l)],e=[mix(PI,.26,open),mix(PI,.30,open)];
 gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);const sp=mix(1,1.7,Math.min(r,l));use(shadeP,{fit,off:[0,py0-.05*hop,0],size,k:(1-out)*pop,hs:[.85*sp,1.2*mix(1,1.3,open)]});gl.bindVertexArray(quad);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);gl.disable(gl.BLEND);gl.enable(gl.DEPTH_TEST);
 if(out<1){const po=[off[0]-.5*q,off[1]-(1.6+1/fit[1]*1.3)*q+.25*Math.sin(PI*Math.min(1,out*1.6))*(1-out),-.5*Math.min(1,out*3)];
  use(paperP,{fit,ends:[e[0]+1.1*out,e[1]-.5*out],wings:[w[0]+1.3*out,w[1]+.8*out],rot:[rot[0]-1.1*out,rot[1]+.5*out,rot[2]+1.0*q],off:po,size,puff:1-r,t:clock,flat_:Math.sin(PI*seg([T.ends[0],T.go+.25]))*.9,seed:[.36,.59],wrapped:1-r});tex(paperP,'print',0,printT);tex(paperP,'crumple',1,crumpleT);gl.activeTexture(gl.TEXTURE0);gl.bindVertexArray(sheet);gl.drawElements(gl.TRIANGLES,pi.length,gl.UNSIGNED_SHORT,0)}
 if(mode=='unwrap'&&u>T.right[0]){gl.bindVertexArray(quad);for(const i of[1,0]){use(slabP,{fit,rot,off,size,half_:[.9,1.26],spin:i?.026:-.026,at:[0,0,i?.012:.02]});tex(slabP,'cover',0,backT);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}}};
const draw=()=>{gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);if(mode=='sealed'||mode=='unwrap'){drawPack();return}
 if(u<T.end)drawPack();if(mode=='cards')return;
 const a=back(ease(grow),1.3),w0=0,off=[0,mix(mid,cy,a),0],size=mix(k*.62,k,a),rot=[tilt[1]*grow+.9*Math.sin(PI*grow)*.5,tilt[0]*grow-Math.sin(PI*grow)*.6],p=opts.foils[foilNo],L=mix(2.9,-3.1,peel);
 gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);use(shadeP,{fit,off,size,k:Math.min(1,grow),hs:[2,.8]});gl.bindVertexArray(quad);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);gl.disable(gl.BLEND);
 gl.enable(gl.DEPTH_TEST);if(mode!='deal'){use(cardP,{fit,rot,off,size,half_:1,lift:0,L:9,under:mode=='prize'?-9:L});tex(cardP,'cover',0,cT[p.art]);gl.bindVertexArray(quad);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}
 if(mode!='prize'){const w=mode=='lift'?Math.max(0,peel-.5)*4:0;drawFoil({fit,rot,off:[off[0]-w*k*2,off[1]+w*k*1.6,0],size,L:peel<.004?9:L})}};
let was=0,raf=0,off=false;const loop=t=>{if(off)return;const dt=Math.min(.05,(t-was)/1000||0);was=t;step(dt);draw();raf=requestAnimationFrame(loop)};
let ro:ResizeObserver|null=null;
Promise.all([load(ART+'crumple.png',true).then(t=>crumpleT=t),load(ART+{pack:'sheet.jpg',single:'sheet-single.jpg',dedicated:'sheet-dedicated.jpg'}[opts.wrapper]).then(t=>printT=t),load(BACK).then(t=>backT=t),...[0,1,2,3,4].flatMap(i=>[load(`${ART}p${i}.jpg`).then(t=>cT[i]=t),load(`${ART}r${i}.jpg`).then(t=>rT[i]=t)])]).then(()=>{
 if(off)return;size();fresh();ro=new ResizeObserver(size);ro.observe(root.querySelector('footer'));raf=requestAnimationFrame(loop)}).catch(()=>{if(!off)opts.onFail()});
return()=>{off=true;cancelAnimationFrame(raf);ro?.disconnect();removeEventListener('resize',size);stopSong();ac?.close().catch(()=>{});gl.getExtension('WEBGL_lose_context')?.loseContext()};
}
