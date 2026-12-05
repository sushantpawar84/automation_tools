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
