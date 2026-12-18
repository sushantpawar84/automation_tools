/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.status;

import java.util.HashMap;
import java.util.Map;

/** Synthetic string status codes (USR-xxxx) used only by the Service Test Studio regression tests. */
public class ResponseStatus {
    public static final String INFO = "Info";
    public static final String ERROR = "Error";
    public static final String SUCCESS = "Success";
    public static final String VAL_ERR = "Validation Error";

    public static final String USR_0001 = "USR-0001";
    public static final String USR_0005 = "USR-0005";

    public static final Map<String, Status> RES_STATUS = new HashMap<String, Status>();

    static {
        RES_STATUS.put(USR_0001, getStatus(USR_0001, INFO, SUCCESS));
        RES_STATUS.put(USR_0005, getStatus(USR_0005, ERROR, VAL_ERR));
    }
}
