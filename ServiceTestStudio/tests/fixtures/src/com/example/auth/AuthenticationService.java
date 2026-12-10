/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.auth;

/** Synthetic multi-operation class (not named LoginProcessor) used by the class-finder regression tests. */
public class AuthenticationService extends BaseRequestProcessor {

    public LogoutWSRs processLogout(RequestContext ctx, Logout request) {
        LogoutWSRs rs = new LogoutWSRs();
        rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_INFO_LOGGED_OUT));
        return rs;
    }

    public LoginWSRs processLogin(RequestContext ctx, Login request) {
        LoginWSRs rs = new LoginWSRs();
        if (request.getPassword() == null) {
            throw WSException.createWSException("E200", "Password required");
        }
        if (!directory.verify(request.getUserId(), request.getPassword())) {
            rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_ERROR_INVALID_CREDENTIALS));
        } else {
            rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_INFO_SUCCESS));
        }
        return rs;
    }
}
