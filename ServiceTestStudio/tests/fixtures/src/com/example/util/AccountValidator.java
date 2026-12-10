/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.util;

/** Synthetic validation helper (second layer) used only by the regression tests. */
public class AccountValidator {

    public boolean isValidAccountId(String accountId) {
        if (accountId == null) {
            return false;
        }
        String id = accountId.trim();
        if (id.length() < 4 || id.length() > 12) {
            return false;
        }
        for (int i = 0; i < id.length(); i++) {
            if (!Character.isDigit(id.charAt(i))) {
                return false;
            }
        }
        return true;
    }
}
