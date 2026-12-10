/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.gateway;

/** Synthetic remote interface (EJB style) used only by the regression tests. */
public interface AccountGateway {
    boolean accountExists(String accountId) throws java.rmi.RemoteException;
}
