export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.avm/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
# Local secrets (Helius key, fork endpoint). Never commit .env.
if [ -f "$(dirname "${BASH_SOURCE[0]:-$0}")/.env" ]; then
  . "$(dirname "${BASH_SOURCE[0]:-$0}")/.env"
fi
