/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.processor;

import com.example.gateway.AccountGateway;
import com.example.status.CEBeanConstants;
import com.example.util.AccountValidator;

/** Synthetic processor (entry layer) used only by the Service Test Studio regression tests. */
public class GetBalanceProcessor extends BaseRequestProcessor {

    private AccountGateway gateway;

    public GetBalanceWSRs process(RequestContext reqctx, GetBalance request) {
        GetBalanceWSRs rs = new GetBalanceWSRs();
        if (messageLog.isEnabled(1)) {
            messageLog.println(1, "GetBalanceProcessor.process entry");
        }
        AccountValidator validator = new AccountValidator();
        if (!validator.isValidAccountId(request.getAccountId())) {
            rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_ERROR_INVALID_ACCOUNT));
            return rs;
        }
        if ("EUR".equals(request.getCurrency())) {
            rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_ERROR_UNSUPPORTED_CURRENCY));
            return rs;
        }
        try {
            boolean found = gateway.accountExists(request.getAccountId());
            if (!found) {
                rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_ERROR_ACCOUNT_NOT_FOUND));
            } else {
                rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_INFO_SUCCESS));
            }
        } catch (Exception ex) {
            throw WSException.createWSException("E500", "Balance lookup failed");
        }
        return rs;
    }
}
