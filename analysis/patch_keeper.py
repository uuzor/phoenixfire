"""Case (b): patch one of the four hardcoded keeper keys in ProgramData.

The check is  memcmp(keeper_key, const[i], 32) == 0  over four consts at
.rodata 0x24e200. ProgramData = 45-byte header + ELF, so the first const lives
at 45 + 0x24e200. We overwrite const[0] with a key we control.

MARKED: PATCHED BINARY. This .so is not the one running on mainnet.
"""
import sys, json; sys.path.insert(0,'analysis')
from rpc import call, acct_full
from solders.pubkey import Pubkey
from solders.keypair import Keypair

PD="C258LjtN8Q928yz2nJe5kwQycckGfWBSrhZBP2mTpLQt"
LOADER="BPFLoaderUpgradeab1e11111111111111111111111"
CONST0=45+0x24e200

keep=Keypair()
open("keys/keeper_fork.json","w").write(keep.to_json())
print("fork keeper:", keep.pubkey())

v=acct_full(PD)
d=bytearray(v["data"])
assert d[45:49]==b"\x7fELF", "ELF not at 45"
old=bytes(d[CONST0:CONST0+32])
print("old const[0]:", Pubkey.from_bytes(old))
d[CONST0:CONST0+32]=bytes(keep.pubkey())

payload={"lamports":v["lamports"],"data":bytes(d).hex(),"owner":LOADER,
         "executable":False,"rentEpoch":0}
print("writing", len(bytes(d)), "bytes ...")
r=call("surfnet_setAccount",[PD,payload])
print("setAccount:", "OK" if "error" not in r else json.dumps(r["error"])[:300])

d2=acct_full(PD)["data"]
print("verify const[0]:", Pubkey.from_bytes(d2[CONST0:CONST0+32]),
      "match:", d2[CONST0:CONST0+32]==bytes(keep.pubkey()))
print("ELF intact:", d2[45:49]==b"\x7fELF")
