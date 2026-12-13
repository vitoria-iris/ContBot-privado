precision mediump float;
/** @resolution */
uniform vec2 u_res;
/** @label Textura
 @content */
uniform sampler2D u_tex;
/** @label Cor
 @color
 @default #ffffff */
uniform vec3 u_cor;
void main(){vec4 t=texture2D(u_tex,gl_FragCoord.xy/u_res);gl_FragColor=vec4(min(t.rgb*u_cor*1.15,vec3(t.a)),t.a);}