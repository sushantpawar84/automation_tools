package com.example.gateway;

/** Synthetic remote interface (EJB style) used only by the regression tests. */
public interface AccountGateway {
    boolean accountExists(String accountId) throws java.rmi.RemoteException;
}
