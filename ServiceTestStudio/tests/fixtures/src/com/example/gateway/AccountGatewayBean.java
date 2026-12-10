/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.gateway;

/** Synthetic bean implementing AccountGateway (third layer) used only by the regression tests. */
public class AccountGatewayBean {

    private AccountDao dao;

    public boolean accountExists(String accountId) {
        if (accountId.startsWith("9")) {
            throw new AccountNotFoundException(accountId);
        }
        return dao.find(accountId) != null;
    }
}
