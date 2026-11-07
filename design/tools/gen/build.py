import sys, importlib
sys.path.insert(0, __file__.rsplit('/', 1)[0])
for m in sys.argv[1:] or ['auth']:
    importlib.import_module(m)
    print('built', m)
