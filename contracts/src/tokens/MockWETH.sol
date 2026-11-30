// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockWETH is ERC20 {
    constructor() ERC20("ExitLane Mock WETH", "mWETH") {}

    function mint(address account, uint256 amount) external {
        _mint(account, amount);
    }
}
