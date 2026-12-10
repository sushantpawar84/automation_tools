/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.status;

/** Synthetic response status codes used only by the Service Test Studio regression tests. */
public class StatusWrapper {
    public static final int INFO_SUCCESS = 0;
    public static final int ERROR_GENERAL_ERROR = 100;
    public static final int ERROR_ACCOUNT_NOT_FOUND = 4104;
    public static final int ERROR_INVALID_ACCOUNT = 4102;
    public static final int ERROR_UNSUPPORTED_CURRENCY = 4105;
    public static final int ERROR_INVALID_CREDENTIALS = 4201;

    public static Status getInstance(int code) {
        return new Status(code);
    }
}
