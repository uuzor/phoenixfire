// Featured traders: hardcoded discovery seed (public wallets only — nothing
// here is private). Built from an on-chain sweep: every active trader in the
// Phoenix GlobalTraderIndex with an open position, ranked client-side by
// unrealized open-trade PnL. Positions move, so the app re-resolves opens,
// entries and PnL live on every visit; this file only decides WHO to watch.
// To refresh the set, re-run the GTI scan and replace the array.
export const FEATURED_TRADERS = [
  "2MaED45PFPRE7E1kgN7g8UhM4TMCpP2Nh1DTXfKDQhHd",
  "shi2vWBiXc22rCizxfQ8suURokHgrLVb1KGTQgg2nwY",
  "Cf9AmFqAWwFyYSomJqQAKbKhMTTRcV12yNnNBDPt4mzg",
  "4tku27rXqru1an8oukSABB9AEf64xT2EiWCCCki3WUPb",
  "5sxxgSFgoh2DuG9RmWgkVS3wDkvcSGf6X7mFCbxNMMQX",
  "6sRH3NhRYgJWUmpkoQY5BQbFkCnbbWkxoM6AtNfjcNZM",
  "DfYZxGjRPjHJw2KgrkxEbpV2WaMZqAdQa4BLwgBPUYK5",
  "Hpc8STXrxdJ15EQekuW9PEYCF2XGgpYt37eoaDubng2d",
  "7KHx2Uc5qsqz652eXbu8Qtabi5KLxWJLgxFzcaBzP32i",
  "stnkwFt5Ao6Kq9QqfuLchMHJDxBSD6sqeJfiqM3aAKr",
  "EibQ2VYpzj18qSdEBkmxWVzde7FzamTxVG9rZyY689Yj",
  "DEarTsyqm3bEw1qfWVbdfkVXHPoLr5fzZf1D5rnJnjSx",
  "HEEwNUFyac34Ey3wg438jDeumQKVE9HJvTZ9bxqt9QyE",
  "Jk5PbAERM3XsHo5gRwKv7U49NeaGx9eKTzvMdeyU4YV",
  "4PZE1GQhk8Yo7yvDCsVJ1QebPh8oYbPanMHRCbzskGnZ",
  "sp1nLqqjVZ1kTusFjJmHp1xHDpH6M4F7KXCr1iJ3xpX",
  "4nPU7mb2aV15s78ZneuL2iYuZefdvwL7DpUjE7TkSvSr",
  "CbnbWKdfpusDXXpQ7STx3gYZRUKXQAadzFKshB3mcuV7",
  "44NufeScNk1tmecRRPBfZaS5bEM68pCaBnbRMpZCTLBd",
  "Hxp7NNBaciowQHQXePRjTJn82yfCb46Ln2zcy24zB8cn",
  "4GDPQkaEhoR6mJxXUsUbMP4V18dJ6KCzYiseeWh1zoxk",
  "G2jeNabajL6xKYcoxx4jfPSa1jJMj9w3SaumgRwJGtWd",
  "2xmdxjo4XDmP2tGb2xQXUv5mRC52QkWdGYVu8S1ixyTr",
  "B4PRAeby5L9Dyk99UxdW5HYLoTPrTMPm9oKhnZT1yVc3",
  "Ajb1K6dAHNdaeAFT48sDW8pEKBLcHVLHs91mVCvc8GD2",
  "4fxBWapARcqu3MD5EGYNu5Zx6FXF63kMRx1E6ieRXYX2",
  "ERTxeMLoJfJnBmpStLVyqMfzG2gsHbqdrPKtf4ekBcWk",
  "3pYGZw5mR3mCqZ5AQDEMFES9hAFEhBFtir9N4EMQ1Us1",
  "BCrFTASsNsoCGuJryMLX2QL8ANwXDdsXRKahX1Rspxn7",
  "FLgiRDfzzzR47yvz1L3vfrB294onf8bZTCznRspwPiwM",
];
