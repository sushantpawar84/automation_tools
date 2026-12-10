/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.status;

/** Synthetic mapping from internal constants to response codes (regression-test fixture). */
public class StatusMapper {
    public static Status getStatus(int ceBeanStatusCode) {
        Status status = null;
        switch (ceBeanStatusCode) {
            case CEBeanConstants.CEBEAN_INFO_SUCCESS:
                status = StatusWrapper.getInstance(StatusWrapper.INFO_SUCCESS);
                break;
            case CEBeanConstants.CEBEAN_ERROR_ACCOUNT_NOT_FOUND:
                status = StatusWrapper.getInstance(StatusWrapper.ERROR_ACCOUNT_NOT_FOUND);
                break;
            case CEBeanConstants.CEBEAN_ERROR_INVALID_ACCOUNT:
                status = StatusWrapper.getInstance(StatusWrapper.ERROR_INVALID_ACCOUNT);
                break;
            case CEBeanConstants.CEBEAN_ERROR_UNSUPPORTED_CURRENCY:
                status = StatusWrapper.getInstance(StatusWrapper.ERROR_UNSUPPORTED_CURRENCY);
                break;
            case CEBeanConstants.CEBEAN_ERROR_INVALID_CREDENTIALS:
                status = StatusWrapper.getInstance(StatusWrapper.ERROR_INVALID_CREDENTIALS);
                break;
            default:
                status = StatusWrapper.getInstance(StatusWrapper.ERROR_GENERAL_ERROR);
        }
        return status;
    }
}
