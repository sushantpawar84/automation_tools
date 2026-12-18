/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.sso;

import com.example.status.CEBeanConstants;

/** Synthetic inner processor that reports the numeric CEBEAN success code (0) on its own response. */
public class SsoKeyProcessor {

    public SsoKeyWSRs processKey(Login request) {
        SsoKeyWSRs rs = new SsoKeyWSRs();
        if ("LOCKED".equals(request.getUserId())) {
            rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_ERROR_INVALID_CREDENTIALS));
            return rs;
        }
        rs.setStatus(WebServiceResponseUtil.getSingleStatus(CEBeanConstants.CEBEAN_INFO_SUCCESS));
        return rs;
    }
}
