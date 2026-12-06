"""Generic CPI proxy driver: run arbitrary Jupiter instructions under our PDA owner."""
import sys
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from solders.instruction import Instruction, AccountMeta

IX_PROBE_RAW = bytes([239, 149, 133, 105, 24, 141, 82, 126])


def probe_raw_ix(user, owner, jup_accounts, disc, data, program=PERP_PROBE):
    metas = [AccountMeta(user, True, True), AccountMeta(owner, False, True)]
    for pk, w in jup_accounts:
        metas.append(AccountMeta(pk, False, w))
    payload = IX_PROBE_RAW + disc + len(data).to_bytes(4, "little") + data
    return Instruction(program, payload, metas)
