/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.sso;

import com.example.status.ResponseStatus;

/** Synthetic wrapper operation that reports its own string status codes (USR-xxxx) instead of the inner code 0. */
public class SsoLoginProcessor {

    private SsoKeyProcessor keyProcessor;

    public SsoLoginWSRs processSsoLogin(RequestContext ctx, Login request) {
        SsoLoginWSRs response = new SsoLoginWSRs();
        if (request.getUserId() == null) {
            response.setStatus(WebServiceUtil.getResponseStatus(1, ResponseStatus.USR_0005, null, null));
            return response;
        }
        SsoKeyWSRs keyRs = keyProcessor.processKey(request);
        if ("0".equals(keyRs.getStatus().getStatusCode())) {
            response.setStatus(WebServiceUtil.getResponseStatus(1, ResponseStatus.USR_0001, null, null));
        } else {
            response.setStatus(keyRs.getStatus());
        }
        return response;
    }
}
