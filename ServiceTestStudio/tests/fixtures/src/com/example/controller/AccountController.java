/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.controller;

/** Synthetic controller used only by the Service Test Studio regression tests. */
@Controller
public class AccountController {

    @RequestMapping(value = "/api/accounts/{accountId}", method = RequestMethod.GET)
    public @ResponseBody AccountRs getAccount(HttpServletRequest request, @PathVariable String accountId) {
        if (!SessionValidator.validateSession(request)) {
            throw new AuthorizationFailedException("No session");
        }
        if (accountId == null || accountId.isEmpty()) {
            throw new HttpRequestIncorrectParamterException("accountId");
        }
        return service.getAccount(accountId);
    }

    @RequestMapping(value = "/api/transfers", method = RequestMethod.POST)
    public @ResponseBody TransferRs createTransfer(@RequestBody TransferRq rq) {
        return service.transfer(rq);
    }
}
