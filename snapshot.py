"""Expose pinned HF snapshot files to the paired controller in bounded pieces."""
import base64, os, re, tempfile
from pathlib import Path
from huggingface_hub import try_to_load_from_cache

LIMIT = 8 * 1024 * 1024

def allowed(name):
    return bool(re.fullmatch(r'[\w-][\w.-]*\.(json|safetensors|model|txt|jinja|tiktoken)',name))

def folder(repo, revision):
    if repo=='rackpilot/tiny-test' and os.environ.get('RACK_TEST_MODEL'):
        return Path(os.environ['RACK_TEST_MODEL'])
    cached=try_to_load_from_cache(repo,'config.json',revision=revision)
    return Path(cached).parent if isinstance(cached,str) else None

def snapshot(stage,m):
    op=m['action']
    if op=='resolve':
        if m['repo']=='rackpilot/tiny-test' and os.environ.get('RACK_TEST_MODEL'): return {'revision':'fixture'}
        from huggingface_hub import model_info
        try: return {'revision':model_info(m['repo']).sha}
        except Exception: return {'revision':None}
    if op=='list':
        base=folder(stage.repo,stage.revision)
        if not base: raise ValueError('Cannot locate downloaded model cache')
        stage.files={p.name:p for p in base.iterdir() if allowed(p.name) and p.is_file()}
        return {'files':{k:p.stat().st_size for k,p in stage.files.items()}}
    if op=='read':
        with stage.files[m['name']].open('rb') as f:
            f.seek(m['offset'])
            return {'data':base64.b64encode(f.read(LIMIT)).decode()}
    if op=='borrow':
        from model_library import ROOT,valid,regular_dir
        repo,revision=m['repo'],m['revision']
        if not valid(repo) or not re.fullmatch('[a-f0-9]{40,64}',revision): raise ValueError('Invalid revision')
        files=m['files']
        if not files or not all(allowed(k) and isinstance(v,int) and v>=0 for k,v in files.items()):
            raise ValueError('Invalid file list')
        dest=ROOT/('models--'+repo.replace('/','--'))/'snapshots'/revision
        if regular_dir(dest.parent.parent) and regular_dir(dest.parent) and regular_dir(dest) and all((dest/k).is_file() and (dest/k).stat().st_size==size for k,size in files.items()):
            stage.restored_source=str(dest)
            return {'ready':True}
        if m['keep']:
            for parent in (dest.parent.parent,dest.parent):
                parent.mkdir(exist_ok=True)
                if not regular_dir(parent): raise ValueError('Unsafe cache directory')
            if dest.exists(): raise ValueError('Incomplete local revision. Repair the local cache or disable retention.')
        stage.temp_dir=Path(os.environ['RACK_BORROW'])/'snapshot'
        stage.temp_dir.mkdir()
        stage.final_dir=dest if m['keep'] else stage.temp_dir.parent/'ready'
        stage.expected=files
        return {'ready':False}
    if op=='begin':
        files=m['files']
        if not files or not all(allowed(k) for k in files): raise ValueError('Invalid snapshot file')
        existing=folder(m['repo'],m['revision'])
        def complete(base):
            return base and all((base/k).is_file() and (base/k).stat().st_size==size for k,size in files.items())
        if complete(existing):
            stage.restored_source=str(existing)
            return {'ready':True}
        if not re.fullmatch('[0-9a-f-]{36}',m['id']): raise ValueError('Invalid snapshot')
        base=Path(os.environ['HF_HUB_CACHE'])
        stage.final_dir=base/('rackpilot-'+m['id'])
        if complete(stage.final_dir):
            stage.restored_source=str(stage.final_dir)
            return {'ready':True}
        stage.temp_dir=Path(tempfile.mkdtemp(prefix='restore-',dir=base))
        stage.expected=files
        return {'ready':False}
    if op=='write':
        name=m['name']
        if name not in stage.expected: raise ValueError('Unknown snapshot file')
        with (stage.temp_dir/name).open('ab') as f:
            if f.tell()!=m['offset']: raise ValueError('Invalid snapshot offset')
            f.write(base64.b64decode(m['data'],validate=True))
        return {}
    if op=='finish':
        for name,size in stage.expected.items():
            if (stage.temp_dir/name).stat().st_size!=size: raise ValueError('Incomplete snapshot')
        if not stage.final_dir.exists(): stage.temp_dir.rename(stage.final_dir)
        else: stage.final_dir=stage.temp_dir
        stage.restored_source=str(stage.final_dir)
        return {}
    raise ValueError('Invalid snapshot request')
