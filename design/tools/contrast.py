import sys
def lum(h):
    h=h.lstrip('#'); r,g,b=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    f=lambda c: c/12.92 if c<=0.03928 else ((c+0.055)/1.055)**2.4
    return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b)
def ratio(a,b):
    la,lb=sorted([lum(a),lum(b)],reverse=True); return (la+0.05)/(lb+0.05)
pairs=[
 ("ink on white","#14241B","#FFFFFF",4.5),
 ("ink on surface","#14241B","#F4F7F5",4.5),
 ("muted on white","#52645A","#FFFFFF",4.5),
 ("muted on surface","#52645A","#F4F7F5",4.5),
 ("green on white","#1F6B45","#FFFFFF",4.5),
 ("white on green","#FFFFFF","#1F6B45",4.5),
 ("white on green-hover","#FFFFFF","#185637",4.5),
 ("ink on yellow","#14241B","#D5B523",4.5),
 ("yellow-text on white","#7A6410","#FFFFFF",4.5),
 ("success text on tint","#17603A","#E3F3EA",4.5),
 ("warning text on tint","#6F5A00","#FBF3CF",4.5),
 ("danger on white","#B3261E","#FFFFFF",4.5),
 ("danger text on tint","#8E1D17","#FCE8E6",4.5),
 ("info text on tint","#1F5C8F","#E4EFF8",4.5),
 ("border-strong vs white (UI 3:1)","#7C8F84","#FFFFFF",3.0),
 ("focus ring vs white (3:1)","#1F6B45","#FFFFFF",3.0),
 ("white on sidebar","#E6EFEA","#17402B",4.5),
 ("yellow on sidebar","#D5B523","#17402B",3.0),
]
bad=0
for n,a,b,t in pairs:
    r=ratio(a,b); ok=r>=t; bad+=not ok
    print(f"{'OK ' if ok else 'FAIL'} {r:5.2f} (need {t}) {n}")
sys.exit(bad)
