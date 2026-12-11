# Explorer verification data (Arc Testnet, Blockscout)

Everything below was checked read-only: the deployed code on Arc Testnet was compared with a fresh compile of the saved input file. No key, no `.env`, no transaction, no contract change.

| Contract | Address | Solidity | Optimizer | EVM | SPDX | Result |
| --- | --- | --- | --- | --- | --- | --- |
| ArcLanceEscrow | `0xae2eca889198f06b808a043430e94bf062d38c61` | 0.8.28+commit.7893614a | on, 200 runs | cancun | MIT | runtime code identical to the chain |
| ArcLanceP2P | `0xc1fe0448bfbdfaf1beace88f3a4b6275c2afcb4e` | 0.8.28+commit.7893614a | on, 200 runs | cancun | MIT | runtime code identical to the chain |
| ArcLanceEscrowV2 | `0x957ad62cffe6038845a09506b18452320544950a` | 0.8.28+commit.7893614a | on, 200 runs | cancun | MIT | runtime code identical to the chain |
| ArcLanceInvoicePay | `0xc449aa97457daeb15f2b34c73657b55dbf248342` | 0.8.28+commit.7893614a | on, 200 runs | cancun | MIT | runtime code identical to the chain |
| UsernameRegistry | `0x18B54eCC8D05Da7DD07F4E812063fE739fC8016F` | 0.8.26+commit.8a97fa7a | on, 200 runs | cancun | MIT | runtime code identical to the chain |

## Explorer links (all verified, full match)

| Contract | Explorer link | Status |
| --- | --- | --- |
| UsernameRegistry | https://explorer.testnet.arc.io/address/0x18B54eCC8D05Da7DD07F4E812063fE739fC8016F | current |
| ArcLanceInvoicePay | https://explorer.testnet.arc.io/address/0xc449aa97457daeb15f2b34c73657b55dbf248342 | current |
| ArcLanceEscrowV2 | https://explorer.testnet.arc.io/address/0x957ad62cffe6038845a09506b18452320544950a | current |
| ArcLanceEscrow | https://explorer.testnet.arc.io/address/0xae2eca889198f06b808a043430e94bf062d38c61 | legacy, kept for existing data |
| ArcLanceP2P | https://explorer.testnet.arc.io/address/0xc1fe0448bfbdfaf1beace88f3a4b6275c2afcb4e | legacy, kept for existing data |

On the explorer use compiler `v` + the Solidity version above, **Solidity (Standard JSON input)**, and upload the matching file from this folder. Do not enable extra optimizer or EVM options in the form: they are inside the file.

## Constructor arguments (ABI-encoded hex, no 0x prefix)

### ArcLanceEscrow
```
000000000000000000000000ca56f8482b2b242427ce6e1fb0e8c5591baf06b1000000000000000000000000360000000000000000000000000000000000000000000000000000000000000089b50855aa3be2f677cd6303cec089b5f319d72a000000000000000000000000ca56f8482b2b242427ce6e1fb0e8c5591baf06b1
```
- owner: `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`
- usdc: `0x3600000000000000000000000000000000000000`
- eurc: `0x89b50855aa3be2f677cd6303cec089b5f319d72a`
- arbiter: `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`

### ArcLanceP2P
```
000000000000000000000000ca56f8482b2b242427ce6e1fb0e8c5591baf06b10000000000000000000000003600000000000000000000000000000000000000000000000000000000000000ca56f8482b2b242427ce6e1fb0e8c5591baf06b1
```
- owner: `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`
- usdc: `0x3600000000000000000000000000000000000000`
- arbiter: `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`

### ArcLanceEscrowV2
```
000000000000000000000000ca56f8482b2b242427ce6e1fb0e8c5591baf06b1000000000000000000000000360000000000000000000000000000000000000000000000000000000000000089b50855aa3be2f677cd6303cec089b5f319d72a000000000000000000000000ca56f8482b2b242427ce6e1fb0e8c5591baf06b10000000000000000000000008004a818bfb912233c491871b3d84c89a494bd9e0000000000000000000000008004b663056a597dffe9eccc1965a193b7388713
```
- owner: `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`
- usdc: `0x3600000000000000000000000000000000000000`
- eurc: `0x89b50855aa3be2f677cd6303cec089b5f319d72a`
- arbiter: `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`
- identityRegistry: `0x8004a818bfb912233c491871b3d84c89a494bd9e`
- reputationRegistry: `0x8004b663056a597dffe9eccc1965a193b7388713`

### ArcLanceInvoicePay
```
000000000000000000000000360000000000000000000000000000000000000000000000000000000000000089b50855aa3be2f677cd6303cec089b5f319d72a
```
- usdc: `0x3600000000000000000000000000000000000000`
- eurc: `0x89b50855aa3be2f677cd6303cec089b5f319d72a`

### UsernameRegistry
No constructor arguments. Leave the field empty.

## Notes

- UsernameRegistry was compiled with Solidity 0.8.26, not 0.8.28. The repo's `hardhat.config.cjs` says 0.8.28, so the deployment was made with another setup. The match is exact with 0.8.26, optimizer on with 200 runs, EVM cancun, source name `contracts/UsernameRegistry.sol`, no remappings. Its creation transaction contains the compiled init code and nothing else.
- The four ArcLance contracts were deployed through Circle's contract platform, so their creation calls come from a factory. The recorded Foundry compile metadata (compiler, settings, remappings, and the keccak256 of every source file) was used to rebuild each input, and every source file matched its recorded hash.
- Each input file keeps the recorded `remappings`, so the metadata hash matches too (a full match, not a partial one).
- If the explorer asks for the license, choose MIT.

- UsernameRegistry was compiled with Solidity 0.8.26, but `hardhat.config.cjs` says 0.8.28, so the config does not match what is on chain.
