package com.clarity.splitwise.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SplitExpenseSplitDTO {
    private String id;
    private String expenseId;
    private String personId;
    private String personEmail;
    private String personName;
    private BigDecimal paidAmount;
    private BigDecimal owedAmount;
    private BigDecimal percentage;
    private BigDecimal shares;
    @JsonProperty("isPaid")
    private boolean isPaid;
    private String createdAt;
}

