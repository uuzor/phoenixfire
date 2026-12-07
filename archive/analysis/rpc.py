import json, base64, os, urllib.request
RPC=os.environ.get("PHOENIX_FORK_RPC", "http://127.0.0.1:8899")
def call(m,p):
    b=json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode()
    r=urllib.request.Request(RPC,data=b,headers={"Content-Type":"application/json"})
    with urllib.request.urlopen(r,timeout=40) as f: return json.loads(f.read())
def acct(a):
    v=call("getAccountInfo",[a,{"encoding":"base64"}])["result"]["value"]
    if v is None: return None
    return {"owner":v["owner"],"len":v["space"],"executable":v["executable"],
            "data":base64.b64decode(v["data"][0])}

def acct_full(a):
    v=call("getAccountInfo",[a,{"encoding":"base64"}])["result"]["value"]
    if v is None: return None
    return {"owner":v["owner"],"len":v["space"],"lamports":v["lamports"],
            "executable":v["executable"],
            "data":base64.b64decode(v["data"][0])}
